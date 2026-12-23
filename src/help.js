// SPDX-License-Identifier: GPL-2.0
// The question mark beside a word a beginner may not know: one small popover,
// as in Maskrom Studio (renderer/help.tsx). help.<id> is the word and
// help.<id>.text what is said.
import { t } from './i18n.js?v=WASM_HASH';

const MARK = 'M16 1C7.729 1 1 7.729 1 16s6.729 15 15 15 15-6.729 15-15S24.271 1 16 1Zm0 28C8.832 29 3 23.168 3 16S8.832 3 16 3s13 5.832 13 13-5.832 13-13 13Zm5-17a5.008 5.008 0 0 1-4 4.899V19a1 1 0 0 1-2 0v-3a1 1 0 0 1 1-1c1.654 0 3-1.346 3-3s-1.346-3-3-3-3 1.346-3 3a1 1 0 0 1-2 0c0-2.757 2.243-5 5-5s5 2.243 5 5Zm-3.25 12a1.75 1.75 0 1 1-3.501-.001A1.75 1.75 0 0 1 17.75 24Z';
const CROSS = 'M28.707 27.293a.999.999 0 1 1-1.414 1.414L16 17.414 4.707 28.707a.997.997 0 0 1-1.414 0 .999.999 0 0 1 0-1.414L14.586 16 3.293 4.707a.999.999 0 1 1 1.414-1.414L16 14.586 27.293 3.293a.999.999 0 1 1 1.414 1.414L17.414 16l11.293 11.293Z';
const icon = (d) => `<span class="pf-v6-c-button__icon"><svg class="pf-v6-svg" fill="currentColor" viewBox="0 0 32 32" aria-hidden="true" role="img" width="1em" height="1em"><path d="${d}"/></svg></span>`;
const attr = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** Markup of the question mark for one of the help.<id> texts. */
export function help(id) {
  return `<button class="pf-v6-c-button pf-m-plain pf-m-no-padding help" type="button" data-help="${id}" aria-haspopup="dialog" aria-expanded="false" aria-label="${attr(t('help.what', { word: t(`help.${id}`) }))}">${icon(MARK)}</button>`;
}

/** The question marks of index.html, <span data-help-slot="id">. */
export function fillHelp() {
  document.querySelectorAll('[data-help-slot]').forEach((el) => { el.innerHTML = help(el.dataset.helpSlot); });
}

let shown = null; // { box, button }
function hide(focus) {
  if (!shown) return;
  const { box, button } = shown;
  shown = null;
  box.remove();
  button.setAttribute('aria-expanded', 'false');
  if (focus) button.focus({ preventScroll: true });
}

function show(button) {
  const box = document.createElement('div');
  box.className = 'pf-v6-c-popover';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-labelledby', 'help-title');
  box.setAttribute('aria-describedby', 'help-text');
  box.innerHTML = `<div class="pf-v6-c-popover__arrow"></div><div class="pf-v6-c-popover__content">
    <div class="pf-v6-c-popover__close"><button class="pf-v6-c-button pf-m-plain" type="button" aria-label="${attr(t('help.close'))}">${icon(CROSS)}</button></div>
    <header class="pf-v6-c-popover__header"><div class="pf-v6-c-popover__title"><h2 class="pf-v6-c-popover__title-text" id="help-title"></h2></div></header>
    <div class="pf-v6-c-popover__body" id="help-text"></div></div>`;
  box.querySelector('#help-title').textContent = t(`help.${button.dataset.help}`);
  box.querySelector('#help-text').textContent = t(`help.${button.dataset.help}.text`);
  // A dialog is above everything else on the page, so its popover goes inside.
  (button.closest('dialog') || document.body).append(box);
  const b = button.getBoundingClientRect(), p = box.getBoundingClientRect(), gap = 16;
  const x = Math.max(gap, Math.min(b.left + b.width / 2 - p.width / 2, innerWidth - p.width - gap));
  const above = b.top - p.height - gap >= 0;
  box.classList.add(above ? 'pf-m-top' : 'pf-m-bottom');
  box.style.left = `${x}px`;
  box.style.top = `${above ? b.top - p.height - gap : Math.min(b.bottom + gap, innerHeight - p.height)}px`;
  box.style.setProperty(`--pf-v6-c-popover--m-${above ? 'top' : 'bottom'}--InsetInlineStart`, `${b.left + b.width / 2 - x}px`);
  button.setAttribute('aria-expanded', 'true');
  shown = { box, button };
  box.querySelector('button').focus({ preventScroll: true });
}

document.addEventListener('click', (e) => {
  const button = e.target.closest('[data-help]');
  const same = shown && shown.button === button;
  if (shown && shown.box.contains(e.target) && !e.target.closest('.pf-v6-c-popover__close')) return;
  hide(!!e.target.closest('.pf-v6-c-popover__close'));
  if (button && !same) { e.preventDefault(); show(button); }
});
document.addEventListener('keydown', (e) => {
  // preventDefault: Esc closes the popover, not the window it is in.
  if (e.key === 'Escape' && shown) { e.preventDefault(); hide(true); }
}, true);
document.addEventListener('scroll', (e) => { if (shown && !shown.box.contains(e.target)) hide(); }, true);
window.addEventListener('resize', () => hide());
