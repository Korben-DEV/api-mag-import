"use strict";

const KguPackage = (() => {
  const clean = s => s.replace(/\s+/gu," ").trim();
  const key = s => clean(s.replace(/<[^>]*>/gu," ")).toLowerCase().replace(/ё/gu,"е");
  const titleKey = s => key(s.replace(/^<b>.*?<\/b>\s*/isu,""));
  async function digest(bytes) {
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256",bytes));
    return Array.from(hash,b=>b.toString(16).padStart(2,"0")).join("");
  }

  function field(root, selector) {
    const nodes = root.querySelectorAll(selector);
    if (nodes.length !== 1 || !nodes[0].textContent.trim()) throw Error("Проверьте поле " + selector);
    const copy = nodes[0].cloneNode(true);
    for (const tag of copy.querySelectorAll("*")) {
      if (!["B","STRONG","I","EM","BR","SUP","SUB","A"].includes(tag.tagName)) {
        throw Error("Недопустимый элемент в тексте: " + tag.tagName);
      }
      for (const attr of Array.from(tag.attributes)) tag.removeAttribute(attr.name);
      if (tag.tagName === "A") {
        const address = tag.textContent.trim();
        if (!/^[\w.+-]+@[\w.-]+\.[a-z]{2,}$/iu.test(address)) throw Error("Проверьте адрес электронной почты.");
        tag.setAttribute("href","mailto:" + address);
      }
    }
    return copy.innerHTML.trim();
  }

  function prepared(root) {
    const articles = [...root.querySelectorAll(":scope > article")];
    if (articles.length !== Number(root.dataset.count)) throw Error("Проверьте число статей.");
    return articles.map((block,i) => {
      if (Number(block.dataset.order) !== i+1) throw Error("Нарушена нумерация статей.");
      const fields = {
        header_rus: field(block,'h2[lang="ru"]'),
        body_rus: field(block,'div[lang="ru"]'),
        header_en: field(block,'h3[lang="en"]'),
        body_en: field(block,'div[lang="en"]'),
        annotation: '<p style="text-align: center;">' + field(block,"details p") + "</p>",
      };
      return {fields,category:block.dataset.category};
    });
  }

  async function parse(file) {
    const bytes = await file.arrayBuffer();
    let text;
    try { text = new TextDecoder("utf-8",{fatal:true}).decode(bytes); }
    catch { text = new TextDecoder("windows-1251").decode(bytes); }
    const template = document.createElement("template");
    template.innerHTML = text;
    const root = template.content.querySelector('main[data-kgu="1"]');
    const container = document.createElement("div");
    if (!root) container.append(template.content);
    const items = root ? prepared(root) : KguSource.parse(container);
    if (!items.length) throw Error("В файле нет статей.");
    const seen = new Set();
    return items.map(({fields,category},i) => {
      const title = titleKey(fields.header_rus);
      if (!title || seen.has(title)) throw Error("Пустой или повторный заголовок № " + (i+1));
      seen.add(title);
      const authors = fields.header_rus.match(/^<b>(.*?)<\/b>/iu)?.[1];
      if (!authors) throw Error("Проверьте авторов статьи № " + (i+1));
      return {position:i+1,fields,category,title,authors};
    });
  }

  const compact = s => key(s).replace(/[^\p{L}\d]/gu,"");
  function matchFiles(items,files) {
    const pdfs = files.filter(f=>/\.pdf$/iu.test(f.name));
    if (pdfs.length !== items.length) throw Error("В HTML статей: " + items.length + ". В папке PDF: " + pdfs.length + ".");
    const mapping = new Map();
    const names = items.map(item=>item.authors.split(",").map(a=>compact(a.trim().split(/[. ]/u).at(-1))).filter(Boolean));
    for (const file of pdfs) {
      const stem = file.name.slice(0,-4);
      const prefix = /^\s*(\d+)(?=$|[\s._)–—-])/u.exec(stem);
      const name = compact(stem.replace(/^\s*\d+[\s._)–—-]*/u,""));
      const candidates = items.filter((item,i)=>compact(item.title)===name ||
        (names[i].length && names[i].every(s=>name.includes(s))));
      const position = prefix ? Number(prefix[1]) : candidates.length===1 ? candidates[0].position : 0;
      if (!items[position-1] || mapping.has(position) ||
          (candidates.length && !candidates.some(item=>item.position===position))) {
        throw Error("Проверьте номер и фамилии в файле «" + file.name + "». Для каждого PDF нужен уникальный номер по HTML.");
      }
      mapping.set(position,file);
    }
    return mapping;
  }

  async function attach(items,files) {
    const mapping = matchFiles(items,files);
    const hashes = new Set();
    const result = [];
    for (const item of items) {
      const pdf = mapping.get(item.position);
      const bytes = await pdf.arrayBuffer();
      const hash = await digest(bytes);
      if (hashes.has(hash)) throw Error("Повтор содержимого PDF: " + pdf.name);
      hashes.add(hash);
      let pages;
      try {
        const document = await PDFLib.PDFDocument.load(bytes,{updateMetadata:false});
        pages = document.getPageCount();
      } catch { throw Error("Не удалось прочитать PDF: " + pdf.name); }
      if (!pages) throw Error("Пустой PDF: " + pdf.name);
      result.push({...item,pdf,hash,pages});
    }
    return result;
  }
  return {parse,attach,digest,key,titleKey,clean};
})();
