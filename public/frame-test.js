// Reports whether each framed page finished loading. A page that is refused
// (X-Frame-Options / frame-ancestors) usually never fires "load" with content.
const v = document.getElementById('verdict')
const frames = ['f1', 'f2'].map((id) => document.getElementById(id))
let loaded = 0
for (const f of frames) f.addEventListener('load', () => { loaded += 1 })
setTimeout(() => {
  if (loaded === frames.length) {
    v.textContent = 'Both frames finished loading. Now check that you can SEE the pages in the boxes.'
    v.className = 'ok'
  } else {
    v.textContent = 'Only ' + loaded + ' of ' + frames.length + ' frames loaded. Tell me which box is blank.'
    v.className = 'bad'
  }
}, 8000)
