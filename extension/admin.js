"use strict";

const KguAdmin = (() => {
  const listPath = "/admin/pages/articles/";
  const addPath = listPath + "add/";
  const clean = KguPackage.clean;
  const change = /^\/admin\/pages\/articles\/(\d+)\/change\/$/u;

  function local(url) {
    const target = new URL(url, location.origin);
    if (target.origin !== location.origin) throw Error("Ссылка ведёт на другой сайт.");
    return target;
  }

  async function request(url,body) {
    const target = local(url);
    const response = await fetch(target,{method:body ? "POST" : "GET",body,
      credentials:"same-origin",mode:"same-origin",cache:"no-store",signal:AbortSignal.timeout(body ? 120000 : 35000)});
    if (!response.ok) throw Error("Админка вернула HTTP " + response.status + ".");
    const final = local(response.url);
    const template = document.createElement("template");
    template.innerHTML = await response.text();
    const root = template.content;
    if (root.querySelector('input[type="password"]')) throw Error("Войдите в админку КГУ заново.");
    const errors = [...root.querySelectorAll(".errorlist,.errornote")].map(e=>clean(e.textContent));
    if (errors.length) throw Error(errors.join(" ").slice(0,350));
    return {root,final};
  }

  function options(root,name) {
    const select = root.querySelector("select[name="+name+"]");
    if (!select) throw Error("Сайт не вернул поле «" + name + "».");
    return [...select.options].filter(o=>o.value).map(o=>({id:o.value,label:clean(o.textContent)}));
  }

  async function load() {
    const {root,final} = await request(addPath);
    if (final.pathname !== addPath) throw Error("Нет доступа к добавлению статей.");
    return {numbers: options(root,"number").reverse(), categories: options(root,"category")};
  }

  function readForm(root) {
    const form = root.querySelector('form#articles_form') || root.querySelector('input[name="header_rus"],textarea[name="header_rus"]')?.closest("form");
    if (!form) throw Error("Форма статей недоступна.");
    for (const name of ["csrfmiddlewaretoken","header_rus","header_en","body_rus","body_en","annotation","category","number","position","link"]) {
      if (!form.elements.namedItem(name)) throw Error("Отсутствует поле " + name);
    }
    return form;
  }

  async function existing(number) {
    let page = await request(listPath);
    const site = number.label.split(" - ")[0];
    const filter = [...page.root.querySelectorAll("#changelist-filter a")].find(a=>clean(a.textContent)===site);
    if (filter) page = await request(new URL(filter.getAttribute("href"),page.final));
    const seen = new Set(), records = [];
    while (true) {
      if (page.final.pathname !== listPath || seen.has(page.final.href)) throw Error("Проверьте доступ к списку статей.");
      seen.add(page.final.href);
      if (!page.root.querySelector("#changelist")) throw Error("Не удалось прочитать список статей.");
      for (const row of page.root.querySelectorAll("#result_list tbody tr")) {
        const cells = [...row.cells];
        const issue = cells.find(c=>clean(c.textContent)===number.label);
        if (!issue) continue;
        const a = row.querySelector("th a") || row.querySelector("a");
        const url = local(new URL(a.getAttribute("href"),page.final));
        if (!change.test(url.pathname)) throw Error("Неизвестный адрес карточки.");
        records.push({url,title:KguPackage.titleKey(a.textContent)});
      }
      const current = Number(page.final.searchParams.get("p") || 1);
      const next = [...page.root.querySelectorAll(".paginator a[href]")].map(a=>new URL(a.getAttribute("href"),page.final))
        .find(url=>Number(url.searchParams.get("p"))===current+1);
      if (!next) return records;
      page = await request(next);
    }
  }

  function values(form,name) {
    return form.elements.namedItem(name).value.replace(/\r\n?/gu,"\n").trim();
  }

  async function verify(record,item,number) {
    const {root,final} = record;
    if (!change.test(final.pathname)) throw Error("Нет подтверждения записи. Повторите сверку.");
    const form = readForm(root);
    for (const [name,value] of Object.entries({...item.fields,number:number.id,category:item.categoryId,position:String(item.position)})) {
      if (values(form,name) !== value.trim()) throw Error("Расхождение в поле «"+name+"». Проверьте карточку "+final.pathname);
    }
    const link = form.elements.namedItem("link").closest(".form-row")?.querySelector("a[href]");
    if (!link) throw Error("В карточке отсутствует ссылка PDF.");
    const pdf = local(new URL(link.getAttribute("href"),final));
    if (!pdf.pathname.startsWith("/media/")) throw Error("Проверьте адрес сохранённого PDF.");
    const response = await fetch(pdf,{mode:"same-origin",credentials:"same-origin",cache:"no-store",signal:AbortSignal.timeout(60000)});
    if (!response.ok || await KguPackage.digest(await response.arrayBuffer()) !== item.hash) throw Error("PDF на сайте отличается или недоступен.");
    return final.href;
  }

  async function create(item,number) {
    const {root,final} = await request(addPath);
    const form = readForm(root);
    if (final.pathname !== addPath || !form.querySelector('[name="_continue"]')) throw Error("Проверьте форму создания статьи.");
    if (!options(form,"number").some(n=>n.id===number.id && n.label===number.label) ||
        !options(form,"category").some(c=>c.id===item.categoryId && c.label===item.category)) {
      throw Error("Выпуск или категория изменились. Обновите страницу.");
    }
    const body = new FormData(form);
    for (const [key,value] of Object.entries(item.fields)) body.set(key,value);
    body.set("number",number.id);
    body.set("category",item.categoryId);
    body.set("position",String(item.position));
    body.set("link",item.pdf,item.pdf.name);
    body.set("_continue","Сохранить и продолжить редактирование");
    return verify(await request(addPath,body),item,number);
  }

  async function run(items,number,report,stopped) {
    if (!navigator.locks) throw Error("Недоступна блокировка одновременного импорта.");
    await navigator.locks.request("kgu-import-"+number.id,{ifAvailable:true},async lock=>{
      if (!lock) throw Error("Этот выпуск уже обрабатывается в другой вкладке.");
      const prior = await existing(number);
      const found = new Map();
      for (const record of prior) {
        const item = items.find(row=>row.title===record.title);
        if (!item || found.has(item.position)) throw Error("В выпуске есть другая статья или дубликат. Сверьте выбранный номер.");
        found.set(item.position,record);
      }
      for (const item of items) {
        if (stopped()) return;
        const previous = found.get(item.position);
        if (!previous) continue;
        report(item,"Сверяю");
        report(item,"Уже есть",await verify(await request(previous.url),item,number));
      }
      for (const item of items) {
        if (stopped()) return;
        if (found.has(item.position)) continue;
        report(item,"Загружаю");
        const url = await create(item,number);
        report(item,"Сохранено",url);
      }
    });
  }
  return {load,run};
})();
