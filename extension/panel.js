"use strict";

(() => {
  if (!/^\/admin\/pages\/(?:articles\/.*)?$/u.test(location.pathname) || document.querySelector('input[type="password"]')) return;
  const host = document.createElement("aside");
  host.id = "kgu-import";
  host.style.cssText = "position:fixed;bottom:16px;right:16px;z-index:2147483600";
  const shadow = host.attachShadow({mode:"open"});
  shadow.innerHTML = `
    <style>
      :host{font:13px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#19191b;text-align:left}
      *{box-sizing:border-box} [hidden]{display:none!important}
      section{width:min(380px,calc(100vw - 32px));background:white;border:1px solid #dedee2;border-radius:15px;box-shadow:0 10px 32px #0002;overflow:hidden}
      header{display:flex;align-items:center;justify-content:space-between;padding:13px;gap:12px}
      strong{font-size:14px}small,summary span{display:block;color:#57575e;font-size:12px}
      main{padding:0 13px 13px;max-height:calc(100vh - 112px);overflow:auto}
      button,select{font:inherit;color:inherit;border:1px solid #dedee3;border-radius:8px;min-height:34px;background:#f7f7f8;padding:6px 8px;cursor:pointer}
      header button{font-size:12px;min-height:27px;padding:4px 8px}
      button:hover:enabled{background:#eeeef0}button:disabled,select:disabled{opacity:.55;cursor:default}
      label{display:block;margin-bottom:9px;font-weight:600}select{font-weight:400;background:#fff;margin-top:4px;width:100%}
      .files{display:grid;grid-template-columns:1fr 1fr;gap:7px;margin-bottom:10px}
      #start,#stop{width:100%;margin-top:8px}#start{font-weight:600;background:#242426;color:white;min-height:38px}
      #start:hover:enabled{background:#414144}
      #message{margin:8px 0 0;overflow-wrap:anywhere;color:#48484e}
      #list{max-height:34vh;overflow:auto}details{border-top:1px solid #eee;padding:7px 0;overflow-wrap:anywhere}
      summary{cursor:pointer}summary span{padding-left:14px}a{color:inherit}#log{display:inline-block;margin-top:8px}
      section:has(main[hidden]){width:auto}p{margin:8px 0}progress{width:100%;accent-color:#252527}
    </style>
    <section>
      <header><div><strong>Импорт статей КГУ</strong><small id="count">Статей 0 · PDF 0</small></div><button id="toggle">Свернуть</button></header>
      <main>
        <label>Выпуск журнала<select id="issue" disabled><option>Загружаю выпуски…</option></select></label>
        <div class="files"><button id="html">HTML / HTM</button><button id="pdf">Папка PDF</button></div>
        <input hidden type="file" id="source" accept=".htm,.html">
        <input hidden type="file" id="folder" multiple webkitdirectory>
        <label id="categoryBox" hidden>Общая категория<select id="category"></select></label>
        <div id="list"></div>
        <button id="start" disabled>Создать статьи</button>
        <button id="stop" hidden>Остановить</button>
        <p id="message" role="status"></p><progress id="progress" hidden></progress>
        <a id="log" hidden>Скачать журнал</a>
      </main>
    </section>`;
  document.body.append(host);
  const el = id=>shadow.getElementById(id);
  const message = text=>{ el("message").textContent=text; };
  const main = shadow.querySelector("main");
  el("toggle").onclick = ()=>{
    main.hidden = !main.hidden;
    el("toggle").textContent = main.hidden ? "Развернуть" : "Свернуть";
  };

  let config, source, files = [], items = [], busy = false, stop = false, current;
  const states = new Map();
  const number = ()=>config?.numbers.find(n=>n.id===el("issue").value);
  function options(select,choices,label) {
    select.replaceChildren(new Option(label,""),...choices.map(x=>new Option(x.label,x.id)));
  }
  function update() {
    const total = source?.length || 0;
    const complete = [...states.values()].filter(s=>s.url).length;
    el("count").textContent = "Статей " + total + " · PDF " + files.length + (states.size ? " · Сверено " + complete + "/" + total : "");
    for (const control of main.querySelectorAll("select,button:not(#stop)")) control.disabled = busy;
    el("start").disabled = busy || !number() || !items.length || items.some(a=>!a.categoryId);
    el("start").textContent = states.size ? "Сверить и продолжить" : "Создать статьи";
    el("progress").value = complete;
  }

  function render() {
    el("list").replaceChildren();
    el("categoryBox").hidden = !items.length;
    for (const item of items) {
      const row=document.createElement("details");
      const summary=document.createElement("summary");
      summary.textContent=item.position + ". " + item.authors;
      const hint=document.createElement("span");
      hint.textContent=item.pdf.name + " · " + item.pages + " стр.";
      const state=document.createElement("span");
      state.id="state"+item.position;
      state.textContent=item.category || "Выберите категорию";
      summary.append(hint,state);
      const select=document.createElement("select");
      select.setAttribute("aria-label","Категория статьи "+item.position);
      options(select,config.categories,"Выберите категорию");
      select.value=item.categoryId || "";
      select.onchange=()=>{
        item.categoryId=select.value;
        item.category=select.value ? select.selectedOptions[0].text : "";
        state.textContent=select.selectedOptions[0].text;
        el("category").value="";
        update();
      };
      row.append(summary,select);
      for (const value of Object.values(item.fields)) {
        const p=document.createElement("p");
        const template=document.createElement("template");
        template.innerHTML=value.replace(/<br\s*\/?>/giu," ");
        p.textContent=template.content.textContent;
        row.append(p);
      }
      el("list").append(row);
    }
    update();
  }

  async function prepare() {
    items=[];
    states.clear();
    render();
    if (!source || !files.length) {
      message(source ? "Выберите папку с отдельными PDF." : "Выберите HTML или HTM сборника.");
      return;
    }
    message("Сверяю файлы и считаю страницы…");
    const result = await KguPackage.attach(source,files);
    for (const item of result) {
      const match = config.categories.filter(c=>KguPackage.key(c.label)===KguPackage.key(item.category || ""));
      if (match.length===1) item.categoryId=match[0].id;
    }
    items=result;
    el("category").value="";
    render();
    message("Страниц: "+items.reduce((s,a)=>s+a.pages,0)+". Проверьте выпуск, порядок и категории перед записью.");
  }

  for (const [button,input] of [["html","source"],["pdf","folder"]]) {
    el(button).onclick=()=>{el(input).value=""; el(input).click();};
    el(input).onchange=async()=>{
      const selection=[...el(input).files];
      el(input).value="";
      if (!selection.length || busy) return;
      busy=true;
      update();
      try {
        items=[];
        states.clear();
        el("progress").hidden=true;
        el("log").hidden=true;
        if (input==="source") {
          if (source) {
            files=[];
            el("pdf").textContent="Папка PDF";
          }
          source=null;
          el(button).textContent="HTML / HTM";
          source=await KguPackage.parse(selection[0]);
          el(button).textContent="HTML · "+source.length+" статей";
        } else {
          files=selection.filter(f=>/\.pdf$/iu.test(f.name));
          el(button).textContent="PDF · "+files.length+" файлов";
          if (!files.length) throw Error("В папке нет PDF.");
        }
        await prepare();
      } catch(error) {
        render();
        message(error.message);
      } finally {busy=false;update();}
    };
  }
  el("category").onchange=()=>{
    const choice=config.categories.find(c=>c.id===el("category").value);
    if (!choice) return;
    for (const item of items) {
      item.categoryId=choice.id;
      item.category=choice.label;
    }
    render();
  };
  el("issue").onchange=()=>{
    states.clear();
    el("progress").hidden=true;
    el("log").hidden=true;
    render();
  };
  el("stop").onclick=()=>{stop=true; message("Останавливаю после текущей статьи…");};
  function report(item,status,url) {
    current=item.position;
    states.set(current,{status,url});
    el("state"+current).textContent=status;
    message("Статья "+current+" из "+items.length+". "+status+".");
    update();
  }
  function saveLog(issue) {
    const lines=[issue.label, new Date().toLocaleString("ru"),el("message").textContent];
    for (const item of items) {
      const state=states.get(item.position);
      lines.push("",item.position+". "+item.fields.header_rus,item.category,item.pdf.name+" · "+item.pages+" стр.",
        state?.status || "Ожидает",state?.url || "");
    }
    const a=el("log");
    if (a.href) URL.revokeObjectURL(a.href);
    a.href=URL.createObjectURL(new Blob(["\ufeff"+lines.join("\r\n")],{type:"text/plain;charset=utf-8"}));
    a.download="КГУ-"+issue.id+"-импорт.txt";
    a.hidden=false;
  }
  el("start").onclick=async()=>{
    const issue=number();
    if (busy || !issue || el("start").disabled) return;
    if (!confirm(issue.label+"\nСтатей: "+items.length+". PDF: "+files.length+".\nСоздать недостающие записи в этом выпуске?")) return;
    busy=true;
    stop=false;
    current=null;
    states.clear();
    render();
    el("stop").hidden=false;
    el("progress").hidden=false;
    el("progress").max=items.length;
    message("Проверяю существующие статьи…");
    try {
      await KguAdmin.run(items,issue,report,()=>stop);
      message(stop ? "Импорт остановлен." : "Готово. Карточки и PDF сверены: "+items.length+".");
    } catch(error) {
      const reason=error.message==="Failed to fetch" ? "Связь прервалась. При продолжении сначала проверю сайт." : error.message;
      message((current ? "Статья № "+current+". " : "")+reason);
    } finally {
      busy=false;
      el("stop").hidden=true;
      update();
      saveLog(issue);
    }
  };
  busy=true;
  update();
  KguAdmin.load().then(data=>{
    config=data;
    options(el("issue"),data.numbers,"Выберите созданный выпуск");
    options(el("category"),data.categories,"По каждой статье отдельно");
    busy=false;
    update();
  }).catch(error=>message(error.message+" Обновите страницу после входа."));
})();
