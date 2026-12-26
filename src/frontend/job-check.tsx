import {failureHref,failureReport} from "./failure-report";
import {useRef, useState, useEffect} from 'react';
import type { GenerationV1 } from './contracts';

interface Snapshot {
  schema:string; project:string; job:string; revision:string; updatedAt:number;
  stage:string; build:string; operation:string|null; chargeMicro:number|null;
  attemptRef?:string|null; render?:null|{phase:string; plannedMs:number|null};
  output:null|{id?:string; durationMs?:number|null; storage:string; linked?:boolean; activePublication?:boolean};
}

export function JobCheck({job, playbackFailed}: {job:GenerationV1; playbackFailed:boolean}) {
  const [snapshot,setSnapshot] = useState<Snapshot>();
  const [includeOutput,setIncludeOutput] = useState(false);
  const [pending,setPending] = useState(false);
  const [failed,setFailed] = useState<string>();
  const active = useRef<AbortController|null>(null);
  useEffect(()=>()=>active.current?.abort(),[]);
  async function check() {
    if (active.current) return;
    const controller=new AbortController();
    active.current=controller;
    const timeout = setTimeout(()=>controller.abort(),12000);
    setIncludeOutput(false); setPending(true); setFailed(undefined); setSnapshot(undefined);
    let status:number|undefined;
    try {
      const response=await fetch('/api/generations/'+encodeURIComponent(job.id)+'/inspection',
        {cache:'no-store',redirect:'error',signal:controller.signal});
      status=response.status;
      if(!response.ok) throw Error();
      const report=await response.json();
      if(report.schema!=='studio.job/1'||report.job!==job.id) throw Error();
      setSnapshot(report);
    } catch(error) { setFailed(failureHref(failureReport(error,"inspection",status))); }
    finally { clearTimeout(timeout); active.current=null; setPending(false); }
  }
  const stale = snapshot && (job.updatedAt != null && snapshot.updatedAt !== job.updatedAt || (!!job.assetId && job.assetId !== snapshot.output?.id));
  function download(){
    if (!snapshot) return;
    const report={...snapshot,output:includeOutput?snapshot.output:null,playbackFailed,stale,
      reproduction:["Open Studio History","Find this job","Check job and file",...(playbackFailed?["Check the saved preview"]:[])]};
    const link=document.createElement('a');
    link.href=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}));
    link.download='studio-job.json';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),30000);
  }
  return <div className="job-check">
    {playbackFailed && <p role="status">The preview couldn’t load. Check the saved file before trying another generation.</p>}
    <button type="button" className="secondary" disabled={pending} onClick={check}>{pending?'Checking…':snapshot||failed?'Check again':'Check job and file'}</button>
    <div role="status">
      {failed && <p>Couldn’t read this job. Check your connection and project access. No request was sent to the provider. <a href={failed} download="studio-failure.json">Download private error report</a></p>}
      {snapshot && <>
        <p><strong>{snapshot.stage === 'unknown' ? 'Outcome unknown. Reconcile before trying again.' : 'Job · '+snapshot.stage}</strong></p>
        {stale && <p>The saved record differs from this view. Reopen History before acting.</p>}
        {snapshot.output && <p>File · {snapshot.output.storage}. {snapshot.output.storage==='size matches'?'Playback still needs checking.':''}{snapshot.output.linked===false?' The file record does not link back to this job.':''}</p>}
        {snapshot.render && <p>
          Render step · {snapshot.render.phase}
          {snapshot.render.plannedMs != null && <> · Planned {snapshot.render.plannedMs} ms</>}
          {snapshot.output?.durationMs != null && <> · Recorded {snapshot.output.durationMs} ms
            {snapshot.render.plannedMs != null && snapshot.output.durationMs < snapshot.render.plannedMs && " · Shorter than planned. Check the ending."}
          </>}
        </p>}
        <p>Provider charge · {snapshot.chargeMicro==null?'Unknown':'$'+(snapshot.chargeMicro/1e6).toFixed(6)}</p>
        <details>
          <summary>Private report</summary>
          <p>Project {snapshot.project} · Job {snapshot.job}</p>
          {snapshot.attemptRef && <p>Studio attempt {snapshot.attemptRef}</p>}
          <p>Build {snapshot.build?.slice(0,12)} · Revision {snapshot.revision.slice(0,12)}</p>
          <p>Open this report in Images &amp; video in EmDash. It includes job identifiers, times and costs. Review it before sharing.</p>
          {snapshot.output && <label><input type="checkbox" checked={includeOutput} onChange={e=>setIncludeOutput(e.currentTarget.checked)}/> Include the file record and any saved checksum</label>}
          <button type="button" className="secondary" onClick={download}>Download report</button>
        </details>
      </>}
    </div>
  </div>;
}
