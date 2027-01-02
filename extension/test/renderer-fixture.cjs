const assert = require('node:assert/strict');
const {readFileSync, writeFileSync} = require('node:fs');
const path = require('node:path');
const {test} = require('node:test');
const {JSDOM} = require('jsdom');

function rendererScripts(media, {katex = false, bridge = false, extensions = []} = {}) {
  const html = readFileSync(path.join(media, 'index.html'), 'utf8');
  const scripts = [];
  for (const match of html.matchAll(/<!-- host scripts -->|<!-- extension scripts -->|<script src="\/([^"]+)"><\/script>/g)) {
    if (match[0] === '<!-- extension scripts -->') scripts.push(...extensions);
    else if (match[1] === undefined) { if (bridge) scripts.push('bridge.js', 'review.js', 'research-goals.js', 'review-tab.js'); }
    else if (katex || !match[1].startsWith('katex/')) scripts.push(match[1]);
  }
  return scripts;
}

async function renderSnapshot(snapshot, {katex = false, onPoll, onMessage, onView, onProof, onGit, onNotebook, onLinked, onResearch, onAsset, onLeanJobs, onPrepareCheck, onWindow, browser = false, extensions = []} = {}) {
  const media = path.resolve(__dirname, '../../dist/media');
  const html = readFileSync(path.join(media, 'index.html'), 'utf8').replace('<body>', '<body><div id="editor-state"></div><button id="open-source"></button><button id="next-unresolved" hidden></button>');
  const dom = new JSDOM(html, {runScripts: 'outside-only', url: 'https://preview.invalid/'});
  const {window} = dom;
  const errors = [];
  window.addEventListener('error', event => errors.push(event.error));
  const close = window.close.bind(window);
  window.close = () => { close(); assert.deepEqual(errors, [], 'renderer must not emit uncaught errors'); };
  const schedule = window.setTimeout.bind(window);
  window.setTimeout = (fn, delay) => delay === 4000 || delay === 1000 ? (window.glitnirPoll = fn, onPoll?.(fn, delay), 0) : schedule(fn, delay);
  window.Response = Response;
  window.matchMedia = () => ({matches: false});
  window.scrollTo = () => {};
  window.acquireVsCodeApi = () => ({postMessage: message => {
    onMessage?.(message);
    if (message.type === 'exportTarget') {
      queueMicrotask(() => window.dispatchEvent(new window.MessageEvent('message', {data: {type: 'response', id: message.id, status: 200, json: {saved: true, token: 'test-export', siblings: []}}})));
      return;
    }
    if (['gitHistory', 'gitDiff'].includes(message.type)) {
      Promise.resolve(onGit?.(message)).then(json => window.dispatchEvent(new window.MessageEvent('message', {data: {type: 'response', id: message.id, status: 200, json}})));
      return;
    }
    if (message.type === 'listLeanJobs') {
      queueMicrotask(() => window.dispatchEvent(new window.MessageEvent('message', {data: {
        type: 'response', id: message.id, status: 200, json: onLeanJobs?.() ?? {jobs: [], incomplete: false},
      }})));
      return;
    }
    if (message.type === 'prepareCheck') {
      queueMicrotask(() => {
        const reply = onPrepareCheck?.() ?? {status: 200, json: {sha256: null}};
        if (reply.status === 200) window.dispatchEvent(new window.MessageEvent('message', {data: {type: 'editorState', dirty: false}}));
        window.dispatchEvent(new window.MessageEvent('message', {data: {type: 'response', id: message.id, ...reply}}));
      });
      return;
    }
    if (message.type !== 'request') return;
    if (message.path.startsWith('/asset?')) {
      Promise.resolve(onAsset?.(message.path) ?? {status: 404, json: {error: 'not found'}}).then(reply => window.dispatchEvent(new window.MessageEvent('message', {data: {type: 'response', id: message.id, ...reply}})));
      return;
    }
    if (message.path.startsWith('/api/linked?')) {
      Promise.resolve(onLinked?.(message.path) ?? {status: 404, json: {error: 'There is no such notebook.'}}).then(reply => window.dispatchEvent(new window.MessageEvent('message', {data: {type: 'response', id: message.id, status: reply.status ?? 200, json: structuredClone(reply.json)}})));
      return;
    }
    if (message.path.startsWith('/api/research?') && onResearch) {
      Promise.resolve(onResearch(message.path)).then(reply => window.dispatchEvent(new window.MessageEvent('message', {data: {type: 'response', id: message.id, status: reply.status ?? 200, json: structuredClone(reply.json)}})));
      return;
    }
    if (message.path.startsWith('/api/proof/') && onProof) {
      // A reply may name its HTTP status: {httpStatus, json}.
      const reply = onProof(message) || {};
      const [status, json] = reply.httpStatus ? [reply.httpStatus, reply.json] : [200, reply];
      queueMicrotask(() => window.dispatchEvent(new window.MessageEvent('message', {data: {type: 'response', id: message.id, status, json: structuredClone(json)}})));
      return;
    }
    if (message.path === '/api/notebook' && onNotebook) {
      Promise.resolve(onNotebook()).then(reply => window.dispatchEvent(new window.MessageEvent('message', {data: {type: 'response', id: message.id, status: reply.status ?? 200, json: structuredClone(reply.json), research: structuredClone(reply.research)}})));
      return;
    }
    const json = message.path === '/api/notebook' ? snapshot : message.path.startsWith('/api/proof/') ? onProof?.(message) || {} : message.path === '/api/export/styles' ? {css: '.static-notebook{color:black}'} : message.path.startsWith('/api/view?') || message.path.startsWith('/api/view/job?') ? onView?.(message.path) || {} : {queued: []};
    queueMicrotask(() => window.dispatchEvent(new window.MessageEvent('message', {data: {type: 'response', id: message.id, status: 200, json: structuredClone(json)}})));
  }});
  if (browser) window.fetch = async (url, options) => typeof browser === 'function' ? browser(url, options, window) : {ok: true, json: async () => snapshot};
  onWindow?.(window);
  for (const name of rendererScripts(media, {katex, bridge: !browser, extensions})) window.eval(readFileSync(path.resolve(media, name), 'utf8'));
  await new Promise(resolve => setTimeout(resolve, 60));
  return window;
}

module.exports = {rendererScripts, renderSnapshot};
