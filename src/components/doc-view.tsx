import type { ReactNode } from "react";

/** **жирный** внутри строки */
function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith("**") && part.endsWith("**") && part.length > 4 ? <strong key={i}>{part.slice(2, -2)}</strong> : part,
  );
}

/** Простая разметка документа: «# заголовок», «## подзаголовок», «- пункт», пустая строка — новый абзац */
export function DocView({ body }: { body: string }) {
  const out: ReactNode[] = [];
  let list: string[] = [];
  let para: string[] = [];
  const flush = () => {
    if (list.length) {
      out.push(
        <ul key={out.length} className="list-disc pl-6 space-y-1 my-2">
          {list.map((l, i) => (
            <li key={i}>{inline(l)}</li>
          ))}
        </ul>,
      );
      list = [];
    }
    if (para.length) {
      out.push(
        <p key={out.length} className="my-2">
          {para.map((l, i) => (
            <span key={i}>
              {i > 0 && <br />}
              {inline(l)}
            </span>
          ))}
        </p>,
      );
      para = [];
    }
  };
  for (const raw of body.replace(/\r/g, "").split("\n")) {
    const line = raw.trimEnd();
    if (!line.trim()) flush();
    else if (line.startsWith("# ")) {
      flush();
      out.push(
        <h1 key={out.length} className="text-2xl font-bold mt-2 mb-3">
          {inline(line.slice(2))}
        </h1>,
      );
    } else if (line.startsWith("## ")) {
      flush();
      out.push(
        <h2 key={out.length} className="text-lg font-semibold mt-5 mb-1">
          {inline(line.slice(3))}
        </h2>,
      );
    } else if (/^[-•]\s+/.test(line)) {
      if (para.length) flush();
      list.push(line.replace(/^[-•]\s+/, ""));
    } else {
      if (list.length) flush();
      para.push(line);
    }
  }
  flush();
  return <div className="doc-sheet text-[15px] leading-relaxed text-gray-900">{out}</div>;
}
