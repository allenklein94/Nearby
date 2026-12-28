// The homepage demo. It runs only in the visitor's browser: no request, no storage, no analytics, nothing typed leaves the page.
// The sentence is read by ask-reader.js = the app's own rules (scripts/site-ask/build.js), without its AI. This file only puts that reading into words and draws it.
// It answers while you type. What it can't read it says so: an old answer never stays under new words.
(function (root) {
  'use strict';
  var node = typeof module !== 'undefined' && module.exports;
  var ask = node ? require('./ask-reader.js') : null; // in the browser it comes with the first touch of the search, so the page itself stays light
  var DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'], MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var WHEN = { now: 'Right now', today: 'Today', tonight: 'Tonight', tomorrow: 'Tomorrow', weekend: 'This weekend' };
  var WHO = { family: 'Family', groups: 'Big group', coworkers: 'Coworkers', new_people: 'New people' };
  // The person's own word for a meal or drink, where the app files it under a wider name ("Restaurants") or leaves it to its AI.
  var WORDS = [['Brunch', /\bbrunch\b/], ['Breakfast', /\bbreakfast\b/], ['Lunch', /\blunch\b/], ['Sushi', /\bsushi\b/], ['Tacos', /\btacos?\b/], ['Pizza', /\bpizzas?\b/], ['Burgers', /\bburgers?\b/], ['Dinner', /\b(dinner|supper)\b/], ['Drinks', /\b(drinks?|cocktails?)\b/], ['Date', /\b(?:a|first|on a) date\b|\bdate night\b/], ['Birthday', /\bbirthday\b/], ['Party', /\bparty\b(?! of)/]];
  var OWN = /^(Date|Birthday|Party)$/; // you plan these yourself: there is nothing to join
  var SAY = { Barbers: 'Haircut', Salons: 'Hair', Beaches: 'Beach', Parks: 'Park', Museums: 'Museum' };
  var OPEN = /\b(something|anything|fun|bored|ideas?|surprise me|things? to do|what (?:to|can i|can we|should we) do|go(?:ing)? out|hang ?out|get out)\b/;

  function clock(m) { var h = Math.floor(m / 60) % 24, x = m % 60; return (h % 12 || 12) + (x ? ':' + (x < 10 ? '0' : '') + x : '') + (h < 12 ? ' AM' : ' PM'); }
  function day(key, now) {
    var p = key.split('-'), d = new Date(+p[0], p[1] - 1, +p[2]), left = Math.round((d - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 864e5);
    return left >= 0 && left < 7 ? DAYS[d.getDay()] : DAYS[d.getDay()].slice(0, 3) + ', ' + MONTHS[d.getMonth()] + ' ' + d.getDate();
  }
  function readAsk(text, now) {
    var s = String(text || '').toLowerCase(), r = ask.read(String(text || '')), out = { what: null, when: null, time: null, who: null, where: null, people: null, meet: r.people, need: r.need, business: r.business };
    r.pieces.forEach(function (p) {
      if (p.key === 'what') out.what = SAY[p.category] || p.category || null;
      if (p.key === 'when') { var part = s.match(/\b(morning|afternoon|evening|night)\b/); out.when = p.date ? day(p.date, now || new Date()) : WHEN[p.window]; if (part && (p.date || p.window === 'tomorrow')) out.when += ' ' + part[1]; }
      if (p.key === 'clock') { var c = p.clock; out.time = c.at != null ? clock(c.at) : c.after != null && c.before != null ? clock(c.after) + ' to ' + clock(c.before) : c.after != null ? 'After ' + clock(c.after) : 'Before ' + clock(c.before); }
      if (p.key === 'people') out.people = p.count;
      if (p.key === 'who') out.who = WHO[p.party] || null;
      if (p.key === 'where') out.where = p.environment === 'outdoor' ? 'Outdoors' : 'Indoors';
    });
    if (!out.time && r.at != null) out.time = clock(r.at);
    if (out.meet) out.what = null;
    if (!out.meet && (!out.what || /^(Restaurants|Foodie|Fine Dining|Bars & Lounges|Dating)$/.test(out.what))) for (var i = 0; i < WORDS.length; i++) if (WORDS[i][1].test(s)) { out.what = WORDS[i][0]; break; }
    if (r.cuisine && !/^(Sushi|Tacos)$/.test(out.what || '')) { var c = r.cuisine === 'bbq' ? 'BBQ' : r.cuisine.charAt(0).toUpperCase() + r.cuisine.slice(1); out.what = out.what && out.what !== 'Restaurants' ? c + ' ' + out.what.toLowerCase() : c + ' food'; }
    out.open = !out.what && !out.meet && (OPEN.test(s) || !!out.where || !!out.who);
    return out;
  }
  function chips(r) { return [r.what, r.meet ? 'Meet people' : null, r.when, r.time, r.where, r.who, r.people ? (r.people === 1 ? '1 person' : r.people + ' people') : null].filter(Boolean); }
  // found = something to show · part = some of it was read, not what they want to do · none = nothing read
  function state(r) { return r.what || r.meet || r.open ? 'found' : chips(r).length ? 'part' : 'none'; }
  function paths(r) {
    var what = r.what || 'Something fun', p = [];
    if (r.meet) return [{ key: 'join', kicker: 'Meet people', title: r.meet === 'dating' ? 'Dating' : r.meet === 'friends' ? 'Friends' : 'Friends or Dating', meta: 'Two separate, optional modes. You appear in one only if you turn it on.' }];
    if (!r.need && !OWN.test(r.what || '')) p.push({ key: 'join', kicker: 'Join one', title: what + ' with people nearby', meta: 'If somebody nearby is already hosting it, Nearby shows you and says why it fits.' });
    if (!r.need) p.push({ key: 'start', kicker: 'Start your own', title: what + (r.when ? ', ' + r.when.charAt(0).toLowerCase() + r.when.slice(1) : '').replace(/, (sun|mon|tue|wed|thu|fri|sat)/, function (x, d) { return ', ' + d.charAt(0).toUpperCase() + d.slice(1); }), meta: 'What you typed is already filled in. Invite friends, or open it to people nearby.' });
    if (r.what && r.business) p.push({ key: 'ask', kicker: 'Ask nearby businesses', title: chips(r).join(' · '), meta: 'Local places that fit can answer with a real offer. You choose, and you’re booked.' });
    return p;
  }
  if (node) { module.exports = { readAsk: readAsk, chips: chips, paths: paths, state: state }; return; }

  var form = document.getElementById('demo'); if (!form) return;
  var input = document.getElementById('demo-input'), out = document.getElementById('demo-out'), said = document.getElementById('demo-said'), clear = document.getElementById('demo-clear');
  var examples = [].slice.call(document.querySelectorAll('.demo-ex')), shown = null, speak = null;
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; }
  var coming = false, waiting = null;
  function load() {
    if (ask || coming) return; coming = true; var js = document.createElement('script'); js.setAttribute('src', 'assets/site/ask-reader.js');
    js.onload = function () { coming = false; ask = root.NearbyAsk; if (waiting !== null) { var d = waiting; waiting = null; show(d); } };
    js.onerror = function () { coming = false; js.remove(); if (waiting !== null) { waiting = null; shown = null; note('The demo couldn’t load. Check your connection and try again.'); } };
    document.head.appendChild(js);
  }
  function note(words) { out.textContent = ''; out.appendChild(el('p', 'demo-miss', words)); said.textContent = words; }
  // done = Enter, an example, or a pause; otherwise the person is still typing
  function show(done) {
    clear.hidden = !input.value;
    if (!ask) { waiting = done; load(); if (coming) { out.textContent = ''; shown = null; } return; } // never the old answer under new words
    var text = input.value.trim(), r = readAsk(text), c = chips(r), s = text ? state(r) : 'empty', words, key = s + '|' + c.join('|') + '|' + (s === 'found' ? '' : done);
    examples.forEach(function (b) { b.setAttribute('aria-pressed', b.textContent.trim() === text ? 'true' : 'false'); });
    clearTimeout(speak);
    if (s === 'found') words = 'Understood: ' + (c.join(', ') || 'open to ideas') + '.';
    else if (s === 'empty') words = 'Say what you’re in the mood for, or tap an example.';
    else if (s === 'part') words = done ? 'This demo caught that much, but not what you’d like to do. Try an activity, like “bowling Friday with 3 friends”.' : 'And what would you like to do?';
    else words = done ? 'This small demo didn’t understand that. Try an activity and a day, like “bowling Friday with 3 friends”.' : 'Keep going: an activity, a day, how many of you.';
    speak = setTimeout(function () { said.textContent = words; }, done ? 0 : 900); // read aloud after a pause, not at every letter
    if (key === shown) return; shown = key; out.textContent = '';
    if (c.length || s === 'found') {
      var row = el('p', 'demo-chips'); row.appendChild(el('span', 'demo-label', 'What Nearby understood')); c.forEach(function (x) { row.appendChild(el('span', 'chip', x)); });
      if (r.open) row.appendChild(el('span', 'chip chip-open', 'Open to ideas')); out.appendChild(row);
    }
    if (s !== 'found') { out.appendChild(el('p', 'demo-miss', words)); return; }
    var list = el('ul', 'demo-paths');
    paths(r).forEach(function (p) { var li = el('li', 'path path-' + p.key); li.appendChild(el('span', 'path-kicker', p.kicker)); li.appendChild(el('strong', '', p.title)); li.appendChild(el('span', 'path-meta', p.meta)); list.appendChild(li); });
    out.appendChild(list); if (done) { out.classList.remove('demo-in'); void out.offsetWidth; out.classList.add('demo-in'); } else out.classList.remove('demo-in');
  }
  var pause = null;
  input.addEventListener('input', function () { show(false); clearTimeout(pause); pause = setTimeout(function () { if (input.value.trim()) show(true); }, 1500); });
  // the example in the box is there to be replaced: a tap selects it, so the first letter starts a new sentence instead of adding to the old one
  ['pointerover', 'touchstart', 'focusin'].forEach(function (e) { form.addEventListener(e, load, { passive: true }); });
  input.addEventListener('focus', function () { if (examples.some(function (b) { return b.textContent.trim() === input.value.trim(); })) setTimeout(function () { input.setSelectionRange(0, input.value.length); }, 0); });
  form.addEventListener('submit', function (e) {
    e.preventDefault(); clearTimeout(pause); show(true); if (!input.value.trim()) { input.focus(); return; }
    if (window.matchMedia('(pointer: coarse)').matches) input.blur(); // the phone's keyboard would cover the answer
    out.scrollIntoView({ block: 'nearest' });
  });
  clear.addEventListener('click', function () { clearTimeout(pause); input.value = ''; show(false); input.focus(); });
  examples.forEach(function (b) { b.addEventListener('click', function () { clearTimeout(pause); input.value = b.textContent.trim(); show(true); }); });
  // the page opens with the first example and its answer already written in it
})(typeof window !== 'undefined' ? window : this);
