// Project only our own frame. Stacks, filenames, messages, URLs and media never leave this function.
export function failureReport(error:unknown, step:"read"|"decode"|"render"|"inspection", status?:number) {
  let build:string|null=null, frame:null|{script:string;line:number;column:number}=null;
  try {
    const css=document.querySelector<HTMLLinkElement>('link[href^="/creative/home.css?"]');
    const revision=css && new URL(css.href).searchParams.get("v");
    if (revision && /^[a-f0-9]{40}$/.test(revision)) build=revision;
    const stack=error instanceof Error ? error.stack?.slice(0,8192) : "";
    for (const row of stack?.split("\n").slice(0,20) ?? []) {
      const match=row.match(/(https?:\/\/[^\s()]+\/creative\/(home|images-[\w-]{1,32})\.js(?:\?[^\s():]*)?):(\d{1,7}):(\d{1,7})\)?$/);
      if (match && new URL(match[1]).origin===location.origin) {
        frame={script:match[2]+".js",line:Number(match[3]),column:Number(match[4])};
        break;
      }
    }
  } catch { /* Diagnostics are optional. */ }
  return {schema:"studio.failure/1",build,step,status:status??null,frame};
}
export function failureHref(report:object) {
  return "data:application/json;charset=utf-8,"+encodeURIComponent(JSON.stringify(report));
}
