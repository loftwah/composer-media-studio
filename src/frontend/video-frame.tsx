import {useEffect, useRef, useState} from "react";

// A poster belongs to the current page only. No uploads or persistent cache.
// Keep two decoders at most, even on large screens.
const waiting = new Set<() => void>();
let busy = 0;
function pump(){
  while (busy < 2 && waiting.size) {
    const job = waiting.values().next().value!;
    waiting.delete(job);
    job();
  }
}

export function VideoFrame({id, duration}:{id:string;duration:number|null}){
  const ref = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState("Loading frame…");
  useEffect(()=>{
    const canvas = ref.current!;
    const context = canvas.getContext("2d");
    let active: HTMLVideoElement | undefined;
    let timer: number | undefined;
    let done = false;
    function release(){
      waiting.delete(load);
      clearTimeout(timer);
      if(active){
        const video = active;
        active = undefined;
        video.onloadedmetadata = video.onseeked = video.onerror = null;
        video.removeAttribute("src");
        video.load();
        busy--;
        pump();
      }
    }
    function finish(label:string){
      done = true;
      setStatus(label);
      release();
    }
    function load(){
      busy++;
      const video = active = document.createElement("video");
      video.muted = true;
      video.playsInline = true;
      video.preload = "metadata";
      const fail = ()=>finish("Frame unavailable");
      timer = window.setTimeout(fail,15000);
      video.onerror = fail;
      let attempt = 0;
      video.onloadedmetadata = ()=>{
        if(!Number.isFinite(video.duration) || !video.duration) return fail();
        video.currentTime = Math.min(2, video.duration * .24);
      };
      video.onseeked = ()=>{
        if(!context || !video.videoWidth) return fail();
        canvas.width = Math.min(600,video.videoWidth);
        canvas.height = Math.min(900,Math.max(1,Math.round(canvas.width*video.videoHeight/video.videoWidth)));
        try {
          context.drawImage(video,0,0,canvas.width,canvas.height);
          if(!attempt++ && context.getImageData(0,0,canvas.width,canvas.height).data
            .every((value,i)=>i%4===3 || value<20)){
            video.currentTime = video.duration*.53;
            return;
          }
          finish("");
        } catch { fail(); }
      };
      video.src = "/api/assets/"+encodeURIComponent(id)+"/file";
    }
    const observer = new IntersectionObserver(([entry])=>{
      if(done) return;
      if(entry.isIntersecting){
        if(!active) waiting.add(load);
        pump();
      }else release();
    },{rootMargin:"120px"});
    observer.observe(canvas);
    return ()=>{done=true;observer.disconnect();release();};
  },[id]);
  return <span className="take-frame" aria-hidden="true">
    <canvas ref={ref}/>
    {status && <span>{status}</span>}
    <small>▶ {duration ? (duration/1000).toFixed(1)+"s" : "Video"}</small>
  </span>;
}
