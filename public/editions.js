const { sets, works } = JSON.parse(document.querySelector('#catalogue').content.textContent);
const stage = document.querySelector('#stage'),
  player = document.querySelector('#player'),
  share = document.querySelector('#share');
const icons = {
  play: 'M6 3v18l15-9Z',
  next: 'M4 12h16m-7-7 7 7-7 7',
  prev: 'M20 12H4m7 7-7-7 7-7',
  add: 'M12 4v16M4 12h16',
  check: 'm4 12 5 5L20 6',
  close: 'M5 5l14 14M5 19 19 5',
  share: 'M12 15V3M6 9l6-6 6 6M4 14v6h16v-6',
  expand: 'M4 10V4h6m4 0h6v6m0 4v6h-6m-4 0H4v-6',
  up: 'M12 20V4M5 11l7-7 7 7',
  down: 'M12 4v16m-7-7 7 7 7-7',
  open: 'M5 19 19 5M6 5h13v13',
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
};
const icon = (k) =>
  '<svg aria-hidden="true" viewBox="0 0 24 24" fill="' +
  (k === 'play' ? 'currentColor' : 'none') +
  '" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="' +
  icons[k] +
  '"/></svg>';
const esc = (s) =>
  String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const work = (k) => works.find((w) => w.key === k);
const num = (n) => String(n).padStart(2, '0');
const store = 'studio.editions.v1';
let chosen = [],
  persist = true,
  editTitle = '',
  guestTitle = '',
  timer;
try {
  editTitle = (localStorage.getItem(store + '.title') || '').slice(0, 48);
  const keys = JSON.parse(localStorage.getItem(store) || '[]');
  chosen = [...new Set(keys.filter(work))].slice(0, 12);
} catch {
  persist = false;
}
const initialHash = location.hash;
const initial = new URL(location.href).searchParams;
let set = sets.find((s) => s.id === initial.get('show')) || sets[0],
  view = 'featured',
  kind = 'all',
  query = '',
  lineup = [],
  index = 0,
  advance = false,
  noticeTimer;
if (initial.has('pick')) {
  set = sets[0];
  const name = new URLSearchParams(location.hash.slice(1))
    .get('title')
    ?.replace(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g, '')
    .slice(0, 48)
    .trim();
  if (name) {
    guestTitle = name;
    set.title = name;
    document.title = name + ' · Guest edit';
  }
}
const own = () => chosen.map((key) => ({ key, name: work(key).title }));
const pathFor = (entries, title = '') =>
  location.origin +
  '/editions?pick=' +
  entries.map((x) => x.key).join('.') +
  (title.trim() ? '#' + new URLSearchParams({ title: title.trim() }) : '');
const cover = (w, high = false) =>
  w.cover
    ? '<img ' +
      (high ? 'fetchpriority="high"' : 'loading="lazy"') +
      ' alt="" draggable="false" src="' +
      w.cover +
      '">'
    : '<span class="placeholder">' + icon('play') + '</span>';
const kindText = (w) => (w.kind === 'video' ? 'Film' : w.kind === 'audio' ? 'Audio' : 'Image');
const duration = (w) =>
  w.ms
    ? Math.floor(w.ms / 60000) + ':' + String(Math.floor(w.ms / 1000) % 60).padStart(2, '0')
    : kindText(w);
function notify(msg) {
  const n = document.querySelector('#status');
  clearTimeout(noticeTimer);
  n.textContent = msg;
  noticeTimer = setTimeout(() => (n.textContent = ''), 3200);
}
function control(action, symbol, label, more = '') {
  return (
    '<button class="round" data-do="' +
    action +
    '" aria-label="' +
    esc(label) +
    '" title="' +
    esc(label) +
    '" ' +
    more +
    '>' +
    icon(symbol) +
    '</button>'
  );
}
function saved(key) {
  const on = chosen.includes(key);
  return control(
    'save',
    on ? 'check' : 'add',
    (on ? 'Remove from' : 'Add to') + ' my edit · ' + work(key).title,
    'data-key="' + key + '" aria-pressed="' + on + '"',
  );
}
function update(keys) {
  if (keys.length > 12) {
    notify('Your edit holds 12 works. Remove one to add another.');
    return false;
  }
  chosen = keys;
  try {
    localStorage.setItem(store, JSON.stringify(chosen));
  } catch {
    persist = false;
  }
  return true;
}
function toggle(key) {
  const add = !chosen.includes(key);
  if (!update(add ? [...chosen, key] : chosen.filter((k) => k !== key))) return;
  const focused = document.activeElement;
  document.querySelectorAll('[data-do=save]').forEach((el) => {
    if (el.dataset.key === key) {
      const next = el.parentNode;
      el.outerHTML = saved(key);
      if (focused === el) next.querySelector('[data-do=save]').focus({ preventScroll: true });
    }
  });
  document.querySelectorAll('.counter').forEach((n) => (n.textContent = chosen.length));
  if (view === 'mine') render();
  const msg = add ? 'Added to my edit' : 'Removed from my edit';
  if (player.open) player.querySelector('[role=status]').textContent = msg;
  else notify(msg);
}
const available = works.filter((w) => w.cover).map((w) => w.key);
const programs = sets.filter((s) => s.id !== 'shared').flatMap((s) => s.entries);
function entry(key) {
  return programs.find((e) => e.key === key) || { key, name: work(key).title };
}
const ordered = [0, 5, 10, 3, 2, 11, 7, 4]
  .map((i) => programs[i]?.key)
  .filter((k) => available.includes(k));
let deck = [...new Set([...ordered, ...available])].slice(0, 8),
  rival = '',
  answers = [];
if (initial.get('play') === 'picks' && !initial.has('pick')) {
  const pairs = (initial.get('pairs') || '').split('.');
  const vs = new URLSearchParams(initialHash.slice(1)).get('vs');
  if (deck.length === 8) view = 'picks';
  if (pairs.length === 8 && new Set(pairs).size === 8 && pairs.every((k) => available.includes(k))) {
    deck = pairs;
    if (/^[01]{4}$/.test(vs)) rival = vs;
  } else if (initial.has('pairs')) notify('Some choices are unavailable. This round is independent.');
}
const winners = () => answers.map((a, i) => entry(deck[i * 2 + a]));
function game() {
  const n = answers.length;
  const done = n === 4;
  const matches = answers.filter((a, i) => String(a) === rival[i]).length;
  return `<main class="game"><div class="row"><div class="kicker">${done ? 'Your edition' : 'Pair ' + num(n + 1) + ' / 04'}</div><div class="steps">${deck
    .slice(0, 4)
    .map((_, i) => '<i class="' + (i < n ? 'picked' : '') + '"></i>')
    .join('')}</div></div>
 <h1 tabindex="-1">${done ? 'Your' : 'Pick'} <em>four</em><span class="sr">${done ? ' picks' : ' · Pair ' + (n + 1) + ' of 4'}</span></h1>
 <p>${done ? (rival ? 'You matched on ' + matches + ' of 4. The dots mark your matches.' : 'Play your edition or challenge a friend to pick from the same pairs.') : rival ? 'Pick one from each pair to see how many you agree on.' : 'Pick one from each pair to make your own edition.'}</p>
 ${
   done
     ? `<div class="grid">${winners()
         .map((e, i) =>
           tile({ ...e, name: (rival && String(answers[i]) === rival[i] ? '● ' : '') + e.name }, i),
         )
         .join('')}</div>
 <div class="actions"><button class="primary" data-do="play">${icon('play')}Play four</button><button class="secondary" data-do="share">Share picks</button><button class="secondary" data-do="challenge">Challenge a friend</button></div>`
     : `<div class="duo">${deck
         .slice(n * 2, n * 2 + 2)
         .map(
           (key, i) =>
             `<button data-do="choose" data-i="${i}">${cover(work(key), true)}<strong><b>${i ? 'B' : 'A'}</b>${esc(entry(key).name)}</strong></button>`,
         )
         .join('')}</div>`
 }
 <div class="row"><button class="quiet" data-do="undo" ${!n ? 'disabled' : ''}>${icon('prev')}Undo</button><button class="quiet" data-do="shuffle">New pairs ${icon('next')}</button></div></main>`;
}
function header() {
  return `<header><a class="brand" href="/editions" aria-label="Media Studio Editions"><span class="symbol"><i></i><i></i><i></i></span>Media Studio</a>
 <nav aria-label="Browse editions">${[
   ['featured', 'Editions'],
   ['explore', 'Explore'],
   ...(deck.length === 8 ? [['picks', 'Pick four']] : []),
   ['mine', 'My edit <b class="counter">' + chosen.length + '</b>'],
 ]
   .map(
     ([id, label]) =>
       `<button data-do="${id}" ${view === id ? 'aria-current="page"' : ''}>${label}</button>`,
   )
   .join('')}</nav>
 <button class="share" data-do="share" ${!works.length ? 'disabled' : ''}>${icon('share')}Share</button></header>`;
}
function tile(entry, i) {
  const w = work(entry.key);
  return `<article class="tile"><button class="art" data-do="open" data-key="${w.key}" aria-label="Open ${esc(w.title)}"><span class="frame">${cover(w)}<span class="time">${duration(w)}</span><span class="hover">${icon(w.kind === 'image' ? 'expand' : 'play')}</span></span>
 <span class="caption">${view === 'featured' ? '<em>' + num(i + 1) + '</em>' : ''}<strong>${esc(entry.name)}</strong></span></button>${saved(w.key)}</article>`;
}
function featured() {
  if (!set?.entries.length)
    return `<main class="shell"><h1>Nothing on view</h1><p>This selection has no listed works.</p><button class="primary" data-do="explore">Explore the gallery</button></main>`;
  const hero = work(set.entries[0].key),
    programs = sets.filter((s) => s.id !== 'shared'),
    pos = programs.indexOf(set);
  const count = set.entries.length;
  const [first, ...rest] = set.title.split(' ');
  return `<main class="show" data-theme="${set.id}"><section class="hero" aria-label="Featured edition">
 <div class="backdrop">${cover(hero, true)}</div>
 <div class="copy">
 <div class="kicker"><span class="line"></span>${pos < 0 ? 'Guest selection' : 'Edition ' + num(pos + 1)} <b>/</b> ${num(count)} ${set.entries.every((e) => work(e.key).kind === 'video') ? (count === 1 ? 'film' : 'films') : count === 1 ? 'work' : 'works'}</div>
 <h1 class="${set.title.length > 14 ? 'long' : ''}">${esc(first)} <span>${esc(rest.join(' '))}</span></h1>
 <p>${esc(set.intro)}</p>
 <div class="actions"><button class="primary" data-do="play">${icon('play')}Play edition</button>
 <button class="secondary" data-do="remix">${icon('add')}Save edit</button></div></div>
 ${sets.length > 1 ? `<div class="turn">${control('prev', 'prev', 'Previous edition')}<div class="dots">${sets.map((s, i) => `<button aria-label="${esc(s.title)}" data-do="show" data-index="${i}" aria-pressed="${s === set}"><i></i></button>`).join('')}</div>${control('next', 'next', 'Next edition')}</div>` : ''}
 </section><section class="rail"><div class="row"><h2>In this edition</h2><button class="quiet" data-do="explore">${icon('grid')}Explore all ${works.length}</button></div>
 <div class="strip">${set.entries.map(tile).join('')}</div></section></main>`;
}
function filtered() {
  return works
    .filter(
      (w) =>
        (kind === 'all' || w.kind === kind) &&
        (w.title + ' ' + w.description).toLowerCase().includes(query.toLowerCase().trim()),
    )
    .map((w) => ({ key: w.key, name: w.title }));
}
function results() {
  return filtered().map(tile).join('') || '<p>No matches. Try a different title or media type.</p>';
}
function explore() {
  return `<main class="shell"><div class="row"><h1>Explore</h1><input type="search" aria-label="Search the gallery" placeholder="Search the gallery" value="${esc(query)}"></div>
 <div class="filters">${['all', 'video', 'image', 'audio']
   .filter((k) => k === 'all' || works.some((w) => w.kind === k))
   .map(
     (k) =>
       `<button data-do="filter" data-kind="${k}" aria-pressed="${k === kind}">${{ all: 'All', video: 'Films', image: 'Images', audio: 'Audio' }[k]}</button>`,
   )
   .join('')}<span id="total" role="status">${filtered().length} works</span></div>
 <div class="grid">${results()}</div></main>`;
}
function mine() {
  return `<main class="shell edit"><h1>My edit</h1><p>${persist ? 'Saved in this browser.' : 'Available until you close this page.'} Choose up to 12 works. The first becomes your cover.</p><label class="name">Edition title<input type="text" maxlength="48" placeholder="Give your edit a name" value="${esc(editTitle)}"></label><div class="actions">
 ${chosen.length ? '<button class="primary" data-do="play">' + icon('play') + 'Play edit</button><button class="secondary" data-do="share">' + icon('share') + 'Share edit</button>' : ''}
 <button class="secondary" data-do="explore">${icon('add')}Add works</button></div>
 <ol>${chosen
   .map((key, i) => {
     const w = work(key);
     return `<li><button data-do="open" data-key="${key}">${cover(w)}<span>${esc(w.title)}<small>${i === 0 ? 'Cover · ' : ''}${kindText(w)}</small></span></button><div>${control('up', 'up', 'Move up · ' + w.title, 'data-i="' + i + '" ' + (!i ? 'disabled' : ''))}${control('down', 'down', 'Move down · ' + w.title, 'data-i="' + i + '" ' + (i === chosen.length - 1 ? 'disabled' : ''))}${control('remove', 'close', 'Remove · ' + w.title, 'data-i="' + i + '"')}</div></li>`;
   })
   .join('')}</ol></main>`;
}
function render() {
  stage.innerHTML =
    header() +
    (view === 'picks'
      ? game()
      : view === 'featured'
        ? featured()
        : view === 'explore'
          ? explore()
          : mine()) +
    '<footer><a href="/gallery">Gallery</a><a href="/studio">Open Studio ' +
    icon('open') +
    '</a></footer>';
}
function go(next) {
  if (next === 'picks' || view === 'picks') {
    const selected =
      set.id === 'shared'
        ? '/editions?pick=' + initial.get('pick') + initialHash
        : '/editions?show=' + set.id;
    history.replaceState(
      null,
      '',
      next === 'picks'
        ? '/editions?play=picks&pairs=' + deck.join('.') + (rival ? '#vs=' + rival : '')
        : selected,
    );
    document.title = (next === 'picks' ? 'Pick four' : set.title) + ' · Media Studio Editions';
  }
  view = next;
  render();
  window.scrollTo(0, 0);
  stage.querySelector('[aria-current=page]').focus({ preventScroll: true });
}
function change(i) {
  set = sets[(i + sets.length) % sets.length];
  history.replaceState(
    null,
    '',
    set.id === 'shared'
      ? '/editions?pick=' + initial.get('pick') + initialHash
      : '/editions?show=' + set.id,
  );
  document.title = set.title + ' · Media Studio Editions';
  render();
  stage.querySelector('[data-do=show][aria-pressed=true]')?.focus({ preventScroll: true });
}
function scheduleStill(media) {
  clearTimeout(timer);
  if (advance && index < lineup.length - 1)
    timer = setTimeout(() => {
      if (player.open && media.isConnected && advance) openItem(index + 1);
    }, 6000);
}
function openItem(n) {
  clearTimeout(timer);
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  index = n;
  const w = work(lineup[n].key);
  const old = player.querySelector('video,audio');
  old?.pause();
  const src = w.path + '/media';
  const content =
    w.kind === 'image'
      ? '<img alt="' + esc(w.title) + '" src="' + src + '">'
      : `<${w.kind} src="${src}" controls playsinline ${w.cover ? 'poster="' + w.cover + '"' : ''}>${w.captions ? '<track default kind="captions" srclang="en" label="English" src="' + w.path + '/captions.vtt">' : ''}</${w.kind}>`;
  player.innerHTML = `<div class="viewer"><div class="row"><span class="kicker">${num(n + 1)} / ${num(lineup.length)} · ${kindText(w)}</span><div class="actions">${saved(w.key)}${control('fullscreen', 'expand', 'Toggle fullscreen')}${control('close', 'close', 'Close viewer')}</div></div>
 <div class="screen">${content}</div>
 <div class="row"><div><h2>${esc(w.title)}</h2><a href="${w.path}" target="_blank" rel="noopener">Details and credits ${icon('open')}</a></div><div class="actions">${control('back', 'prev', 'Previous work', n === 0 ? 'disabled' : '')}${control('forward', 'next', 'Next work', n === lineup.length - 1 ? 'disabled' : '')}</div></div>
 <div class="row"><label><input type="checkbox" ${advance ? 'checked' : ''}> ${w.kind === 'image' ? 'Next after 6 seconds' : 'Continue after playback'}</label><span role="status"></span></div></div>`;
  if (!player.open) player.showModal();

  const media = player.querySelector('video,audio,img');
  if (!player.firstElementChild.requestFullscreen) player.querySelector('[data-do=fullscreen]').remove();
  media.onerror = () => {
    player.querySelector('[role=status]').textContent =
      'Media unavailable. Open details or try the next work.';
  };
  if (w.kind !== 'image') {
    media.onended = () => {
      if (!player.open || !media.isConnected) return;
      if (advance && index + 1 < lineup.length) openItem(index + 1);
      else if (index + 1 === lineup.length)
        player.querySelector('[role=status]').textContent = 'End of edition';
    };
    media.play().catch(() => {
      if (media.isConnected) player.querySelector('[role=status]').textContent = 'Press play to start.';
    });
  }
  if (w.kind === 'image') {
    media.onload = () => scheduleStill(media);
    if (media.complete) scheduleStill(media);
  }
  player.querySelector('input').onchange = (e) => {
    advance = e.target.checked;
    if (w.kind === 'image') scheduleStill(media);
  };
  player.querySelector('[data-do=close]').focus();
}
player.addEventListener('close', () => {
  clearTimeout(timer);
  player.querySelector('video,audio')?.pause();
  player.replaceChildren();
});
function shareOpen(challenge = false) {
  const playing = view === 'picks';
  const invite = playing && (challenge || answers.length < 4);

  const entries = invite
    ? deck.map(entry)
    : playing
      ? winners()
      : view === 'featured'
        ? set?.entries
        : own();
  if (!entries?.length) {
    notify('Choose a work first with the + button.');
    return;
  }
  const link = invite
    ? location.origin +
      '/editions?play=picks&pairs=' +
      deck.join('.') +
      (answers.length === 4 ? '#vs=' + answers.join('') : '')
    : playing
      ? pathFor(entries, 'My four')
      : view === 'featured' && set.id !== 'shared'
        ? location.origin + '/editions?show=' + set.id
        : pathFor(entries, view === 'featured' ? guestTitle : editTitle);
  share.innerHTML = `<div class="row"><h2>${invite ? 'Pick four' : 'Share ' + entries.length + (entries.length === 1 ? ' work' : ' works')}</h2>${control('close', 'close', 'Close share')}</div>
 <p>${invite ? (answers.length === 4 ? 'This link includes your four choices. Friends see how many matched after they pick.' : 'Anyone with the link can try these pairs. Your picks stay here.') : 'Anyone with this link can open the selection in this order. Later changes to your edit stay here.'}</p>
 <div class="mini">${entries.map((e) => cover(work(e.key))).join('')}</div><input aria-label="Edition link" readonly value="${esc(link)}">
 <div class="actions"><button class="primary" data-do="copy">Copy link</button>${navigator.share ? '<button class="secondary" data-do="send">Share via…</button>' : ''}<a href="${esc(link)}" target="_blank" rel="noopener">Preview ${icon('open')}</a></div><p role="status"></p>`;
  share.showModal();
}
document.addEventListener('input', (e) => {
  if (e.target.closest('.name')) {
    editTitle = e.target.value;
    try {
      localStorage.setItem(store + '.title', editTitle);
    } catch {
      persist = false;
    }
    return;
  }
  if (e.target.type !== 'search') return;
  query = e.target.value;
  stage.querySelector('.grid').innerHTML = results();
  document.querySelector('#total').textContent = filtered().length + ' works';
});
document.addEventListener('click', async (e) => {
  const el = e.target.closest('button[data-do]');
  if (!el) return;
  const { do: action, key, kind: k, index: pos, i } = el.dataset;
  if (action === 'close') {
    el.closest('dialog').close();
    return;
  }
  if (action === 'copy' || action === 'send') {
    const input = share.querySelector('input'),
      msg = share.querySelector('[role=status]');
    try {
      if (action === 'send') await navigator.share({ title: 'Media Studio Editions', url: input.value });
      else {
        await navigator.clipboard.writeText(input.value);
        msg.textContent = 'Link copied.';
      }
    } catch (err) {
      if (err.name !== 'AbortError') {
        input.select();
        msg.textContent = 'Copy the selected link.';
      }
    }
    return;
  }
  if (action === 'challenge') return shareOpen(true);
  if (['choose', 'undo', 'shuffle'].includes(action)) {
    if (action === 'shuffle') {
      const pool = available.slice();
      deck = Array.from({ length: 8 }, () => pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
      answers = [];
      rival = '';
      history.replaceState(null, '', '/editions?play=picks&pairs=' + deck.join('.'));
    } else if (action === 'undo') answers.pop();
    else answers.push(Number(i));
    render();
    stage.querySelector('.game h1').focus({ preventScroll: true });
    window.scrollTo(0, 0);
    return;
  }
  if (action === 'share') return shareOpen();
  if (action === 'save') return toggle(key);
  if (action === 'remix') {
    const wasEmpty = !chosen.length;
    const wanted = [...new Set([...chosen, ...set.entries.map((e) => e.key)])];
    if (update(wanted)) {
      if (wasEmpty && !editTitle) {
        editTitle = set.title;
        try {
          localStorage.setItem(store + '.title', editTitle);
        } catch {
          persist = false;
        }
      }
      go('mine');
      notify('Saved to my edit. Move a work up to make it the cover.');
    }
    return;
  }
  if (['up', 'down', 'remove'].includes(action)) {
    const items = [...chosen],
      from = Number(i),
      to = action === 'up' ? from - 1 : from + 1;
    if (action === 'remove') items.splice(from, 1);
    else items.splice(to, 0, items.splice(from, 1)[0]);
    update(items);
    render();
    const li = stage.querySelectorAll('li')[action === 'remove' ? Math.min(from, items.length - 1) : to];
    (
      li?.querySelector('[data-do=' + action + ']:enabled') ||
      li?.querySelector('button') ||
      stage.querySelector('.edit button')
    )?.focus();
    return;
  }
  if (action === 'open' || action === 'play') {
    lineup =
      view === 'picks'
        ? winners()
        : view === 'featured'
          ? set.entries
          : view === 'explore'
            ? filtered()
            : own();
    advance = action === 'play';
    return openItem(key ? lineup.findIndex((e) => e.key === key) : 0);
  }
  if (action === 'back' || action === 'forward') return openItem(index + (action === 'forward' ? 1 : -1));
  if (action === 'fullscreen') {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await player.firstElementChild.requestFullscreen();
    } catch {
      player.querySelector('[role=status]').textContent = 'Use the media controls for fullscreen.';
    }
    return;
  }
  if (action === 'show') return change(Number(pos));
  if (action === 'prev' || action === 'next')
    return change(sets.indexOf(set) + (action === 'next' ? 1 : -1));
  if (action === 'filter') {
    kind = k;
    render();
    stage.querySelector('[data-kind=' + k + ']').focus({ preventScroll: true });
    return;
  }
  if (['featured', 'mine', 'explore', 'picks'].includes(action)) go(action);
});
function move(direction) {
  if (share.open) return;
  if (player.open) {
    if (index + direction >= 0 && index + direction < lineup.length) openItem(index + direction);
  } else if (view === 'featured' && sets.length > 1) change(sets.indexOf(set) + direction);
}
document.addEventListener('keydown', (e) => {
  if (
    !['ArrowRight', 'ArrowLeft'].includes(e.key) ||
    e.altKey ||
    e.metaKey ||
    e.ctrlKey ||
    e.target.matches('input,video,audio')
  )
    return;
  move(e.key === 'ArrowRight' ? 1 : -1);
});
let touch;
document.addEventListener(
  'touchstart',
  (e) => {
    touch = e.touches.length === 1 && e.target.closest('.hero,.screen img') ? e.touches[0] : null;
  },
  { passive: true },
);
document.addEventListener(
  'touchend',
  (e) => {
    if (touch) {
      const dx = e.changedTouches[0].clientX - touch.clientX,
        dy = e.changedTouches[0].clientY - touch.clientY;
      if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 2) move(dx < 0 ? 1 : -1);
    }
    touch = null;
  },
  { passive: true },
);
document.addEventListener(
  'error',
  (e) => {
    const img = e.target;
    if (img.tagName !== 'IMG' || player.contains(img)) return;
    if (img.src.endsWith('/poster-preview')) img.src = img.src.replace(/poster-preview$/, 'poster');
    else img.hidden = true;
  },
  true,
);
window.addEventListener('pageshow', (e) => {
  if (e.persisted) location.reload();
});
if (initial.has('add')) {
  const item = works.find((w) => w.path === '/p/' + initial.get('add'));
  view = 'explore';
  if (item) query = item.title;
  else notify('This work is not in the public gallery.');
  history.replaceState(null, '', '/editions');
}
render();
window.addEventListener('hashchange', () => {
  if (new URL(location.href).searchParams.get('play') === 'picks') location.reload();
});
