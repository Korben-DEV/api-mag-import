"use strict";

const KguSource = (() => {
  const clean = text => text.replace(/[\u200b\ufeff]/gu, "").replace(/\s+/gu, " ").trim();
  const udc = /^(?:УДК|UDC)\s*[:.]?\s*(\d.*)$/iu;
  const rubric = /^(?:(?:ГРНТИ|Рубрика)\s*:?\s*)?(\d\d\.\d\d\.\d\d)(?:[.:\s]+(.*))?$/iu;
  const keyword = /^(?:ключевые\s*слова|key\s*words)\s*[:.：–-]\s*/iu;
  const abstract = /^(?:аннотация|резюме|abstract|annotation|summary)\s*[:.：–-]\s*/iu;
  const supervisor = /^(?:научный руководитель|scientific supervisor)\s*[:.–—-]?\s*/iu;
  const org = /университет|институт|академи[яи]|лицей|гимнази[яи]|школ[аы]|колледж|научный центр|исследовательский центр|МБОУ|МКОУ|ФГБОУ|university|academy|institute|school|college|lyceum|research cent(?:er|re)/iu;
  const copyright = /^©\s*(?:\d{4}\s*[,.:]?\s*)?/u;
  const first = /^((?:\p{Lu}\p{Ll}{0,2}\s*\.\s*){1,3}|\p{Lu}\.\s*\p{Lu}\s+)([\p{L}’'‐‑-]+)$/u;
  const last = /^([\p{L}’'‐‑-]+)\s+((?:\p{Lu}\p{Ll}{0,2}\s*\.\s*){1,3})$/u;

  function names(line) {
    const people = [];
    for (const part of line.replace(copyright, "").split(/[,;]\s*/u)) {
      const text = part.trim().replace(supervisor,"").replace(/[\s\d¹²³⁴⁵⁶⁷⁸⁹*]+$/u, "");
      if (!text) continue;
      const before = first.exec(text);
      const after = last.exec(text);
      if (!before && !after) return [];
      people.push({
        scientificSupervisor: supervisor.test(part.trim()),
        surname: before ? before[2] : after[1],
        initials: (before ? before[1] : after[2]).replace(/\s+/gu, ""),
      });
    }
    return people;
  }

  function lines(root) {
    const result = [];
    let line = "";
    function flush() {
      const value = line.split("\n").map(clean).filter(Boolean).join(" ").replace(/\s+(?=(?:ключевые слова|keywords|key words)\s*:)/iu,"\n");
      if (value) result.push(...value.split("\n"));
      line = "";
    }
    function visit(node, upper) {
      if (node.nodeType === 3) {
        line += upper ? node.data.toUpperCase() : node.data;
        return;
      }
      if (node.nodeType !== 1 || node.matches("script,style,noscript,template,[hidden]")) return;
      if (node.tagName === "BR") { line += "\n"; return; }
      const block = node.matches("article,section,div,p,h1,h2,h3,h4,h5,h6,li,tr,td,th,pre,blockquote");
      if (block) flush();
      const caps = upper || node.style?.textTransform === "uppercase";
      for (const child of node.childNodes) visit(child, caps);
      if (block) flush();
    }
    visit(root, false);
    flush();
    return result;
  }

  function language(rows, keywords) {
    const start = rows.findIndex(row => copyright.test(row) || names(row).length);
    if (start < 0) throw Error("не найдена строка авторов");
    let end = start + 1;
    while (end < rows.length && names(rows[end]).length) end++;
    const authors = rows.slice(start,end).flatMap(names);
    if (!authors.length || rows.slice(start,end).some(row => !names(row).length)) throw Error("не удалось разделить имена авторов");
    let boundary = rows.findIndex(row => abstract.test(row));
    if (boundary < 0) boundary = rows.length - 1;
    let title = rows.slice(0,start);
    const info = rows.slice(end,boundary);
    if (!title.length) {
      let at = info.length - 1;
      while (at > 0 && !org.test(info[at-1]) && /^[^a-zа-яё]*$/u.test(info[at-1])) at--;
      title = info.splice(at);
    }
    if (!title.length || boundary < end || title.some(s => s.includes("@") || s.length > 600)) throw Error("не удалось отделить заголовок от аннотации");
    const summary = rows.slice(boundary).join(" ").replace(abstract, "");
    if (!summary || !keywords.replace(keyword, "")) throw Error("Нет аннотации или ключевых слов.");
    const authorText = authors.map(a => a.initials.replace(/\.(?=.)/gu,". ") + " " + a.surname).join(", ");
    const heading = "<b>" + escape(authorText) + "</b> " + escape(title.join(" "));
    const label = /^key/iu.test(keywords) ? "Keywords" : "Ключевые слова";
    const body = escape(summary) + "<br>\n<b>" + label + ":</b> " + escape(keywords.replace(keyword,""));
    return {heading, body, info, authorText, authors};
  }

  function escape(text) {
    return text.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");
  }

  function parseArticle(rows) {
    const keys = rows.flatMap((s,i) => keyword.test(s) ? [i] : []);
    if (keys.length !== 2 || !/^ключ/iu.test(rows[keys[0]]) || !/^key/iu.test(rows[keys[1]])) {
      throw Error("Ожидаются строки «Ключевые слова» и «Keywords».");
    }
    const header = (start,end) => rows.slice(start,end).filter(s =>
      !udc.test(s) && !rubric.test(s) && !/^(?:DOI|EDN|ББК|BBK)\s*[:.\s]/iu.test(s));
    const ru = language(header(0,keys[0]),rows[keys[0]]);
    const en = language(header(keys[0]+1,keys[1]),rows[keys[1]]);
    if (ru.authors.length !== en.authors.length) throw Error("Разное число авторов RU и EN.");
    const details = en.info.map(line => escape(line).replace(/[\w.+-]+@[\w.-]+\.[a-z]+/giu,
      address => '<a href="mailto:' + address + '">' + address + '</a>'));
    const info = ["<strong>" + escape(en.authorText) + "</strong>", ...details].join("<br>");
    return {header_rus:ru.heading,body_rus:ru.body,header_en:en.heading,body_en:en.body,
      annotation:'<p style="text-align: center;">' + info + "</p>"};
  }

  function parse(root) {
    const articles = [...root.querySelectorAll("article")].filter(el=>!el.parentElement?.closest("article"));
    const groups = [];
    for (const group of articles.length ? articles : [root]) {
      const rows = lines(group);
      const starts = rows.flatMap((row,i) => /^УДК/iu.test(row) && udc.test(row) ? [i] : []);
      if (!starts.length) starts.push(0);
      if (rows.slice(0,starts[0]).some(s=>keyword.test(s))) throw Error("Перед первым УДК найдена другая статья.");
      for (const [i,start] of starts.entries()) {
        try {
          const fields = parseArticle(rows.slice(start, starts[i+1]));
          groups.push({fields, category:group.dataset.category || ""});
        } catch (error) {
          throw Error("Статья № " + (groups.length+1) + ". " + error.message);
        }
      }
    }
    return groups;
  }
  return {parse};
})();
