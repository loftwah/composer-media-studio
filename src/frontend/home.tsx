import { composerShare, composerShowcase } from "../lib/composer-share.ts";
import { createRoot, type Root } from "react-dom/client";
import { flushSync } from "react-dom";
import type { HomeProps, ProjectSummaryV1 } from "./contracts";
import { shareLibraryUrl } from "../lib/share-library";
import { AllMedia } from "./all-media";
import { useState } from "react";
import { RestorePanel } from "./restore-panel";
import "./home.css";

const money = (micro: number) => {
  const n = Number(micro ?? 0) / 1_000_000;
  return n === 0 ? "$0.00" : n < 0.01 ? `$${n.toFixed(3)}` : `$${n.toFixed(2)}`;
};
const count = (n: number, name: string) => `${n} ${name}${n === 1 ? "" : "s"}`;
const counts = (p: ProjectSummaryV1) =>
  [
    count(p.counts.image, "image"),
    count(p.counts.video, "video"),
    count(p.counts.audio, "sound"),
  ].join(" · ");
const path = (p: ProjectSummaryV1, tab: string) =>
  `#/p/${encodeURIComponent(p.id)}/${tab}`;

function ProjectCard({ project }: { project: ProjectSummaryV1 }) {
  return (
    <button
      type="button"
      className="creative-project"
      data-action="open-project"
      data-id={project.id}
    >
      <span className="creative-cover">
        {project.cover ? (
          <img src={project.cover} alt="" loading="lazy" />
        ) : (
          <span className="creative-empty" aria-hidden="true">
            {project.name.slice(0, 1).toUpperCase()}
          </span>
        )}
      </span>
      <span className="creative-project-body">
        <span className="creative-project-title">{project.name}</span>
        <span className="creative-meta">{counts(project)}</span>
        <span className="creative-budget">
          {money(project.budget.spentMicro)} of{" "}
          {money(project.budget.allowanceMicro)} allocated this month
          (estimated)
        </span>
        <span className="creative-open">Open studio →</span>
      </span>
    </button>
  );
}
function WorkQueue({projects,query}:{projects:ProjectSummaryV1[];query:string}) {
  const [expanded,expand]=useState(false);
  const [focus,choose]=useState('All');
  const today=new Date();
  const localDay=[today.getFullYear(),String(today.getMonth()+1).padStart(2,'0'),String(today.getDate()).padStart(2,'0')].join('-');
  const all=projects.flatMap(project=>(project.attention??[]).map(row=>{
    const returned=row.kind==='brief'||row.outcome==='ready'||row.outcome==='blocked';
    const group=returned?'Replies':row.assigned==='agent'?'With agents':row.kind==='work'?'My tasks':row.kind==='notes'?'Review':'Jobs';
    const label=row.kind==='brief'?'Decide':row.outcome==='ready'?'Review result':row.outcome==='blocked'?'Answer agent':row.outcome==='expired'?'Resume':row.outcome==='working'?'In progress':row.assigned==='agent'?'Assigned':row.kind==='notes'?'Review':row.kind==='jobs'?'Check jobs':row.stage==='waiting'?'Waiting':'Next';
    const title=row.kind==='notes'?count(Number(row.title),'open review note'):row.kind==='jobs'?count(Number(row.title),'job')+' to check':String(row.title);
    return {project,row,group,label,title,returned};
  })).filter(({project,row,group,label,title})=>[project.name,title,row.stage,row.due,group,label].join(" ").toLowerCase().includes(query))
    .sort((a,b)=>Number(b.returned)-Number(a.returned)||(a.row.due||"9999").localeCompare(b.row.due||"9999"));
  if(!projects.length)return null;
  const groups=['All','Replies','My tasks','With agents','Review','Jobs'].filter(g=>g==='All'||all.some(a=>a.group===g));
  const current=groups.includes(focus)&&!query?focus:'All';
  const shown=all.filter(a=>current==='All'||a.group===current);
  return <section className="work-queue">
    <div className="creative-section-head"><h2>Work across studios</h2>
      <select aria-label="Open project work" value="" onChange={e=>{if(e.target.value)location.hash=e.target.value}}>
        <option value="">Open project work…</option>
        {projects.map(p=><option key={p.id} value={path(p,"work")}>{p.name}</option>)}
      </select>
    </div>
    {!query && groups.length>2 && <div className="row" role="group" aria-label="Filter work">{groups.map(g=><button type="button" key={g} className={current===g?"secondary":"quiet"} aria-pressed={current===g} onClick={()=>{choose(g);expand(false)}}>{g} · {g==='All'?all.length:all.filter(a=>a.group===g).length}</button>)}</div>}
    {shown.length ? shown.slice(0,expanded||query?undefined:4).map(({project:p,row,label,title,returned})=>
      <a className="work-row" key={p.id+row.kind+row.id} href={path(p,row.kind==="brief"?"work":row.kind==="work"?"work/"+row.id:row.kind==="jobs"?"history":"review")}>
        <span><strong>{title}</strong><small>{p.name}{row.due?' · '+(row.due===localDay?'Due today':row.due<localDay?'Overdue · '+row.due:'Due '+row.due):''}</small></span>
        <b className={returned?'work-reply':''}>{label} →</b>
      </a>) : <span role="status">{query?'No open tasks, reviews or jobs match.':'You’re caught up. Choose a studio to plan the next step.'}</span>}
    {!query&&shown.length>4&&<button type="button" className="secondary" aria-expanded={expanded} onClick={()=>expand(!expanded)}>{expanded?'Show fewer':`Show all ${shown.length}`}</button>}
  </section>;
}
function Productions({ projects, query }: { projects: ProjectSummaryV1[];query:string }) {
  const [showAll, expand] = useState(false);
  const labels = { song: "Music video", footage: "Footage edit", promo: "Spoken promo" };
  const all = projects.flatMap(project => (project.productions ?? []).map(item => ({ project, item })))
    .sort((a,b) => String(b.item.updatedAt).localeCompare(String(a.item.updatedAt)));
  if (!all.length) return null;
  const matches = all.filter(({project,item}) =>
    [project.name,item.title,labels[item.kind]].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  return <section className="production-list" aria-labelledby="productions-title">
    <div className="creative-section-head">
      <h2 id="productions-title">Recent productions</h2>

    </div>
    {matches.slice(0, showAll || query ? undefined : 3).map(({project,item}) =>
      <a className="production-entry" key={item.id} href={path(project, `assemble/${item.kind}/${item.id}`)}>
        <span><span className="creative-meta">{project.name} · {labels[item.kind]}</span>
          <strong>{item.title}</strong></span>
        <span className="creative-meta">Revision {item.revision} · {item.kind === "promo" ? count(item.scenes,"scene") :
          item.outputs ? count(item.outputs, "saved video") : `${item.picked} of ${item.scenes} takes picked`}</span>
        <b>{item.kind === "promo" ? "Edit brief" : item.kind === "footage" ? "Open cut map" :
          item.outputs ? "View versions" : item.picked === item.scenes ? "Preview cut" : "Choose takes"} →</b>
      </a>)}
    {!matches.length && <p role="status">No recent productions match. Try a studio name.</p>}
    {!query && all.length > 3 && <button className="secondary" aria-expanded={showAll} onClick={()=>expand(!showAll)}>{showAll ? "Show fewer" : `Show all ${all.length} recent productions`}</button>}
  </section>;
}

function Home({
  projects,
  resumeProjectId,
  videosConfigured,
  woodhouseShare,
  showcase,
  canEdit,
  canRestore,
}: HomeProps) {
  const [term,search]=useState('');
  const query=term.trim().toLowerCase();
  if (new URLSearchParams(location.search).get("media") === "all") {
    if (location.hostname === "media.loftwah.com") {
      location.replace(shareLibraryUrl(new URLSearchParams(location.search)));
      return null;
    }
    return <AllMedia projects={projects}/>;
  }
  const matching=projects.filter(p=>[p.name,p.goal,p.creativeDirection].join(" ").toLowerCase().includes(query));
  const campaigns=matching.filter(p=>p.releaseTotals).sort((a,b)=>b.releaseTotals!.requests-a.releaseTotals!.requests);
  const hasWork = projects.some(p => p.productions?.length);
  const recent = !query && !hasWork && projects.find((project) => project.id === resumeProjectId);
  return (
    <div className="creative-home">
      <header className="creative-intro">
        <div>
          <h1>Your studios</h1>
          <p>{hasWork ? "Check replies, pick up a production or open a studio." : "Open a studio to pick up your images, films and sound."}</p>
        </div>
        <div className="row"><a className="button secondary" href={location.hostname==="media.loftwah.com"?shareLibraryUrl(new URLSearchParams()):"/?media=all"}>Media library</a><a className="button secondary" href="/editions">View Editions ↗</a>
        {canEdit && projects.length > 0 && (
          <button type="button" className="button" data-action="new-project">
            New studio
          </button>
        )}</div>
      </header>
      {projects.length>0&&<div className="studio-search">
        <input type="search" aria-label="Search studios, tasks and productions" placeholder="Search studios, tasks and productions" value={term} onChange={e=>search(e.target.value)}/>
        {query&&<button className="quiet" onClick={()=>search('')}>Clear search</button>}
        {query&&matching.map(p=><a key={p.id} href={path(p,'work')}>{p.name} · Open work →{p.goal&&<small> · {p.goal}</small>}</a>)}
      </div>}
      <WorkQueue projects={projects} query={query}/>
      {campaigns.length>0&&<details className="work-queue">
        <summary>Release links · {count(campaigns.reduce((n,p)=>n+p.releaseTotals!.requests,0),"page request")} over 7 days</summary>
        {campaigns.map(p=><a key={p.id} className="work-row" href={path(p,'publish')}><span><strong>{p.name}</strong><small>{count(p.releaseTotals!.links,'active link')}</small></span><b>{count(p.releaseTotals!.requests,'request')} →</b></a>)}
      </details>}
      <Productions projects={projects} query={query} />
      <nav className="creative-local-tools" aria-label="Edit files on this device">
        <a href="/tools/images">Edit images</a>
        <a href="/tools/video-clip">Clip video</a>
        <a href="/tools/audio-trim">Trim audio</a>
        <a href="/tools/add-music">Add music</a>
      </nav>
      {recent ? (
        <section
          className="creative-stage"
          aria-labelledby="creative-stage-title"
        >
          <div className="creative-stage-image">
            {recent.cover ? (
              <img src={recent.cover} alt="" />
            ) : (
              <span className="creative-empty" aria-hidden="true">
                {recent.name.slice(0, 1).toUpperCase()}
              </span>
            )}
          </div>
          <div className="creative-stage-copy">
            <h2 id="creative-stage-title">{recent.name}</h2>
            {recent.creativeDirection && (
              <p className="creative-direction">{recent.creativeDirection}</p>
            )}
            <p className="creative-meta">{counts(recent)}</p>
            <p className="creative-budget">
              {money(recent.budget.spentMicro)} of{" "}
              {money(recent.budget.allowanceMicro)} allocated this month
              (estimated)
            </p>
            <div className="creative-stage-actions">
              <a className="button" href={path(recent, "library")}>
                Open library
              </a>
              {canEdit && (
                <>
                  <a className="button secondary" href={path(recent, "create")}>Create &amp; refine</a>
                  <a className="creative-assemble" href={path(recent, "assemble")}>Build a storyboard</a>
                </>
              )}
            </div>
          </div>
        </section>
      ) : projects.length === 0 ? (
        <section className="creative-blank">
          <h2>Start with an idea</h2>
          <p>{canEdit
            ? "Add your own images, video or sound, then create and save new work alongside them."
            : "There are no studios available for this account yet."}</p>
          {canEdit && (
            <button type="button" className="button" data-action="new-project">
              Create your first studio
            </button>
          )}
        </section>
      ) : null}
      {projects.length > 0 && <section aria-labelledby="creative-projects">
        <div className="creative-section-head">
          <h2 id="creative-projects">{query?"Matching studios":"All studios"}</h2>
          <span>{count(matching.length, "studio")}</span>
        </div>
        <div className="creative-grid">
          {matching.map((p) => <ProjectCard key={p.id} project={p} />)}
        </div>
      </section>}
      {showcase.length > 0 && (
        <section
          className="creative-showcase"
          aria-labelledby="creative-showcase-title"
        >
          <div className="creative-section-head">
            <div>
              <h2 id="creative-showcase-title">Made in Media Studio</h2>
              <p>Published work, with the story behind each piece.</p>
            </div>
            {woodhouseShare && (
              <a href={composerShowcase}>Explore published work →</a>
            )}
          </div>
          <div className="creative-film-grid">
            {showcase.map((film) => (
              <article className="creative-film" key={film.slug}>
                {film.hasPoster ? (
                  <video
                    controls
                    playsInline
                    preload="none"
                    poster={`/p/${encodeURIComponent(film.slug)}/poster`}
                    aria-label={film.title}
                  >
                    <source
                      src={`/p/${encodeURIComponent(film.slug)}/media`}
                      type={film.mime}
                    />
                  </video>
                ) : (
                  <a
                    className="creative-film-empty"
                    href={`/p/${encodeURIComponent(film.slug)}`}
                  >
                    Open film<span>{film.title}</span>
                  </a>
                )}
                <h3>{film.title}</h3>
                {film.description && <p>{film.description}</p>}
                <a href={`/p/${encodeURIComponent(film.slug)}`}>
                  Watch and see the source →
                </a>
              </article>
            ))}
          </div>
        </section>
      )}
      <RestorePanel canRestore={canRestore} />
      <section className="creative-footer" aria-label="Studio tools">
        <div>
          <h2>From first idea to finished piece.</h2>
          <p>
            Create or refine a still, animate it, add sound and assemble a cut.
            Each paid request shows an estimate first.
          </p>
        </div>
        <div className="creative-path-links">
          {woodhouseShare && (
            <a className="button secondary" href={composerShare}>
              Browse Share artwork
            </a>
          )}
          <a className="button secondary" href="/help">
            Explore studio tools
          </a>
        </div>
        <p className="creative-provider">
          {videosConfigured
            ? "Video generation is configured; the provider checks funding on submit."
            : "Video generation needs a fal.ai key on this studio."}{" "}
          Uploads, the library and publishing work without a model account.
        </p>
      </section>
    </div>
  );
}
// Only the dedicated, read-only Share source can be framed.
const source = document.querySelector<HTMLElement>("main[data-share-source]");
if (source && location.pathname === "/share-source") {
  window.addEventListener("message", event=>{
    if(event.source!==window.parent || !["https://maestro.loftwah.com","https://composer.loftwah.com"].includes(event.origin)) return;
    if(event.data?.type==="share-theme" && ["dark","light"].includes(event.data.theme))
      document.documentElement.dataset.theme=event.data.theme;
  });
  fetch("/api/state").then(async response=>{
    if(!response.ok) throw Error();
    const {projects} = await response.json();
    createRoot(source).render(<AllMedia projects={projects}/>);
  }).catch(()=>{source.textContent="Couldn’t load your studios. Reload the library to try again."});
}
let root: Root | undefined;
export function renderHome(container: HTMLElement, props: HomeProps): void {
  root ??= createRoot(container);
  flushSync(() => root!.render(<Home {...props} />));
}
export function unmountHome(): void {
  if (root) {
    root.unmount();
    root = undefined;
  }
}
export {
  renderLibrary,
  renderViewer,
  renderCreate,
  renderHistory,
  renderPublish,
  renderWork,
  renderAssemble,
  renderSettings,
  unmountMedia,
} from "./library";

export async function mountShotTrim(form: HTMLFormElement, signal: AbortSignal) {
  const { mountShotTrimRange } = await import("./shot-trim-range");
  mountShotTrimRange(form, signal);
}

export async function mountAudioCompare(container: HTMLElement) {
  const { mountAudioCompare: mount } = await import("./audio-compare");
  mount(container);
}

export async function mountAudioTrim(container: HTMLElement) {
  const { mountAudioTrim: mount } = await import("./audio-trim");
  mount(container);
}

export async function mountImages(container: HTMLElement) {
  const { mountImages: mount } = await import("./images");
  mount(container);
}

export async function mountVideoClip(container: HTMLElement) {
  const { mountVideoClip: mount } = await import("./video-clip");
  mount(container);
}

export async function mountAddMusic(container: HTMLElement) {
  const { mountAddMusic: mount } = await import("./add-music");
  mount(container);
}
