// The homepage demo. It runs only in the visitor's browser: no request, no storage, no analytics, nothing typed leaves the page.
// readAsk() is a small stand-in for the app's own reading of a sentence, with the app's rules: only what the words say (a clock time
// needs a stated or unambiguous hour; "with 4 friends" is 5 people), and never a guess.
(function (root) {
  'use strict';
  var ACTIVITIES = [
    ['Dinner', /\b(dinner|supper)\b/, 'food'], ['Brunch', /\bbrunch\b/, 'food'], ['Lunch', /\blunch\b/, 'food'], ['Tacos', /\btacos?\b/, 'food'], ['Sushi', /\bsushi\b/, 'food'], ['Pizza', /\bpizza\b/, 'food'],
    ['Coffee', /\b(coffee|caf[eé]|latte)\b/, 'food'], ['Drinks', /\b(drinks?|cocktails?|happy hour|bar)\b/, 'food'],
    ['Pickleball', /\b(pickleball|pickle ball)\b/, 'play'], ['Volleyball', /\bvolleyball\b/, 'play'], ['Tennis', /\btennis\b/, 'play'], ['Basketball', /\bbasketball\b/, 'play'], ['Bowling', /\bbowling\b/, 'play'],
    ['Hiking', /\b(hik(e|es|ing)|trail)\b/, 'play'], ['Running', /\b(run|running|jog)\b/, 'play'], ['Yoga', /\byoga\b/, 'play'],
    ['Live music', /\b(live music|concert|band|open mic)\b/, 'night'], ['Comedy', /\bcomedy\b/, 'night'], ['Trivia', /\btrivia\b/, 'night'], ['Movies', /\bmovies?\b/, 'night'], ['Karaoke', /\bkaraoke\b/, 'night'], ['Board games', /\b(board games?|game night)\b/, 'night']
  ];
  var DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  var WORDS = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
  function num(w) { return WORDS[w] || parseInt(w, 10); }
  var N = '(\\d{1,2}|two|three|four|five|six|seven|eight|nine|ten)';

  function readAsk(text) {
    var s = ' ' + String(text || '').toLowerCase().replace(/[“”"!?.]/g, ' ') + ' ';
    var out = { activity: null, kind: 'open', when: null, time: null, people: null, open: /\bsomething\b|\banything\b/.test(s) };
    for (var i = 0; i < ACTIVITIES.length; i++) if (ACTIVITIES[i][1].test(s)) { out.activity = ACTIVITIES[i][0]; out.kind = ACTIVITIES[i][2]; break; }
    var part = /\bmorning\b/.test(s) ? ' morning' : /\bafternoon\b/.test(s) ? ' afternoon' : /\bevening\b/.test(s) ? ' evening' : '';
    if (/\btonight\b/.test(s)) out.when = 'Tonight';
    else if (/\btomorrow night\b/.test(s)) out.when = 'Tomorrow night';
    else if (/\btomorrow\b/.test(s)) out.when = 'Tomorrow' + part;
    else if (/\bweekend\b/.test(s)) out.when = 'This weekend';
    else if (/\btoday\b/.test(s)) out.when = 'Today';
    else for (var d = 0; d < 7; d++) if (new RegExp('\\b' + DAYS[d].toLowerCase() + '\\b').test(s)) out.when = DAYS[d] + part;
    var t = s.match(/\b(?:at |around )?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/) || s.match(/\b(?:at|around)\s(\d{1,2})(?::(\d{2}))?\b/);
    if (t) {
      var h = +t[1], m = t[2] || '', ap = t[3] ? t[3].toUpperCase() : (h >= 1 && h <= 7 ? 'PM' : null); // "at 9" could be either: the app asks
      if (h >= 1 && h <= 12 && (!m || +m < 60) && ap) out.time = h + (m && m !== '00' ? ':' + m : '') + ' ' + ap;
    }
    var p = s.match(new RegExp('\\b(?:for|of|table for) ' + N + '\\b(?!\\s*(?:am|pm|:|hours?|minutes?|days?))')) || s.match(new RegExp('\\b' + N + ' (?:people|of us)\\b'));
    var f = s.match(new RegExp('\\bwith ' + N + '(?: \\w+)? friends\\b'));
    if (f) out.people = num(f[1]) + 1; else if (p && num(p[1]) > 1) out.people = num(p[1]);
    return out;
  }

  function chips(r) {
    var c = []; if (r.activity) c.push(r.activity); if (r.when) c.push(r.when); if (r.time) c.push(r.time); if (r.people) c.push(r.people + ' people'); return c;
  }
  var SAMPLE = { food: ['Taco night, new in town', '5 spots left'], play: ['Beginner-friendly game', '3 spots left'], night: ['Open mic night', '8 going'], open: ['Open mic night', '8 going'] };
  var EXACT = { Coffee: 'Coffee and a walk', Hiking: 'Easy trail hike', Pickleball: 'Beginner pickleball', Volleyball: 'Beach volleyball', Dinner: 'Taco night, new in town' };
  function paths(r) {
    var when = r.when || 'This week', what = r.activity || 'Something fun';
    var line = [r.activity, r.when, r.time, r.people ? r.people + ' people' : null].filter(Boolean).join(' · ');
    return [
      { key: 'join', kicker: 'Already happening', title: EXACT[r.activity] || (r.kind === 'open' || r.activity === 'Live music' ? SAMPLE.open[0] : what + ' with people nearby'), meta: when + ' · about 1.8 mi · ' + (SAMPLE[r.kind] || SAMPLE.open)[1], action: 'Join' },
      { key: 'start', kicker: 'Start your own', title: what + (r.when ? ', ' + r.when.charAt(0).toLowerCase() + r.when.slice(1) : ''), meta: 'What you typed is already filled in. Invite friends, or open it to people nearby.', action: 'Create it' },
      { key: 'ask', kicker: 'Ask nearby businesses', title: line || 'Your request', meta: 'Local places that fit can answer with a real offer. You choose, and you’re booked.', action: 'Ask' }
    ];
  }

  var api = { readAsk: readAsk, chips: chips, paths: paths };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }

  var form = document.getElementById('demo'); if (!form) return;
  var input = document.getElementById('demo-input'), out = document.getElementById('demo-out'), said = document.getElementById('demo-said');
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; }
  function show(text) {
    var r = readAsk(text), c = chips(r); out.textContent = '';
    if (!c.length && !r.open) {
      out.appendChild(el('p', 'demo-miss', 'This small demo only knows a few activities, days and times. Try one of the examples, or something like “bowling Friday with 3 friends”.'));
      said.textContent = 'The demo didn’t recognise that. Try one of the examples.'; return;
    }
    var row = el('p', 'demo-chips'); row.appendChild(el('span', 'demo-label', 'What Nearby understood')); 
    c.forEach(function (x) { row.appendChild(el('span', 'chip', x)); }); if (!r.activity) row.appendChild(el('span', 'chip chip-open', 'Open to ideas')); out.appendChild(row);
    var list = el('ul', 'demo-paths');
    paths(r).forEach(function (p) { var li = el('li', 'path path-' + p.key); li.appendChild(el('span', 'path-kicker', p.kicker)); li.appendChild(el('strong', '', p.title)); li.appendChild(el('span', 'path-meta', p.meta)); list.appendChild(li); });
    out.appendChild(list); out.classList.remove('demo-in'); void out.offsetWidth; out.classList.add('demo-in');
    said.textContent = 'Understood: ' + (c.join(', ') || 'open to ideas') + '. Three ways to make it happen are listed below.';
  }
  function pick(b) { document.querySelectorAll('.demo-ex').forEach(function (x) { x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); }); }
  form.addEventListener('submit', function (e) { e.preventDefault(); if (!input.value.trim()) { input.focus(); return; } pick(null); show(input.value); });
  document.querySelectorAll('.demo-ex').forEach(function (b) { b.addEventListener('click', function () { input.value = b.textContent.trim(); pick(b); show(input.value); }); });
})(typeof window !== 'undefined' ? window : this);
