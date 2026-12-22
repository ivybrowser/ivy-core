// SPDX-License-Identifier: Apache-2.0
// The demo page: a toolbar and a tab strip. It draws what the main process sends, and reports clicks.
import type { DemoApi, DemoState } from './types';

declare const demo: DemoApi;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const bar = $<HTMLInputElement>('address'), strip = $('tabs');

$('back').onclick = () => demo.back();
$('forward').onclick = () => demo.forward();
$('reload').onclick = () => demo.reload();
$('new').onclick = () => demo.newTab();
/** Did the user change the address since the last time it was filled in? */
let typed = false;
bar.oninput = () => { typed = true; };
$<HTMLFormElement>('go').onsubmit = e => { e.preventDefault(); typed = false; bar.blur(); demo.navigate(bar.value); };

/** A cross. */
function closeIcon() {
  const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path');
  for (const [k, v] of Object.entries({ viewBox: '0 0 16 16', width: '12', height: '12', stroke: 'currentColor', 'stroke-width': '1.5' })) svg.setAttribute(k, v);
  p.setAttribute('d', 'M4 4l8 8M12 4l-8 8');
  svg.append(p);
  return svg;
}

function render(s: DemoState) {
  document.documentElement.dataset.theme = s.dark ? 'dark' : 'light';
  $<HTMLButtonElement>('back').disabled = !s.canGoBack;
  $<HTMLButtonElement>('forward').disabled = !s.canGoForward;
  $('reload').classList.toggle('loading', s.loading);
  if (!typed || !document.hasFocus()) { typed = false; bar.value = s.url === 'about:blank' ? '' : s.url; } // never over what is being typed, and never an old address over a page
  document.title = s.title ? `${s.title} - Ivy Core` : 'Ivy Core';
  strip.replaceChildren(...s.tabs.map(t => {
    const el = document.createElement('div');
    el.className = 'tab' + (t.active ? ' active' : '');
    el.onclick = () => demo.selectTab(t.id);
    const label = document.createElement('span');
    label.textContent = t.title;
    const x = document.createElement('button');
    x.append(closeIcon()); x.title = 'Close tab';
    x.onclick = e => { e.stopPropagation(); demo.closeTab(t.id); };
    el.append(label, x);
    return el;
  }));
}
demo.onState(render);
