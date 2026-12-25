const $ = id => document.getElementById(id)
const paths = {
  help:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M9 9a3 3 0 1 1 5 2.3Q12 12 12 14M12 17h.01',
  upload:'M12 16V3m-5 5 5-5 5 5M3 15v5h18v-5',
  download:'M12 3v13m-5-5 5 5 5-5M3 16v5h18v-5',
  arrow:'M3 12h17m-7-7 7 7-7 7',
  link:'M10 13a5 5 0 0 0 7 0l4-4a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-4 4a5 5 0 0 0 7 7l2-2',
  paste:'M8 5H4v17h16V5h-4M8 3h8v4H8Z',
  copy:'M8 8h13v13H8ZM4 16H2V2h14v2',
  globe:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M2 12h20M12 2Q3 12 12 22Q21 12 12 2Z',
  text:'M5 2h10l5 5v15H5ZM14 2v6h6M9 12h7M9 16h5',
  stars:'M10 4Q11 12 19 13Q11 14 10 22Q9 14 1 13Q9 12 10 4ZM19 1v6M16 4h6M20 18v4m-2-2h4',
  chat:'M3 21l1-5a9 9 0 1 1 4 4ZM8 10h8M8 14h5'
}
for (const icon of document.querySelectorAll('i')) {
  icon.innerHTML = '<svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"><path d="'+paths[icon.dataset.icon]+'"/></svg>'
}

const form = $('analysis'), chat = $('chat')
$('help').onclick = () => document.querySelector('dialog').showModal()
function mode(type) {
  for (const [tab, field] of [['youtube','url'], ['upload','file'], ['textMode','transcript']]) {
    $(tab).ariaPressed = String(type === tab)
    const input = form.elements[field]
    input.parentElement.hidden = input.disabled = type !== tab
  }
  const textMode = type === 'textMode'
  form.elements.language.parentElement.hidden = textMode
  form.querySelector('.primary').firstChild.textContent = textMode ? 'Analyze transcript ' : 'Analyze video '
  $('status').textContent = ''
}
for (const tab of ['youtube','upload','textMode']) $(tab).onclick = () => mode(tab)
$('paste').onclick = async () => {
  try { form.elements.url.value = await navigator.clipboard.readText() }
  catch { $('status').textContent = 'Use your device’s paste command in the link field.' }
  form.elements.url.focus()
}

let video
form.onsubmit = async e => {
  e.preventDefault()
  const body = new FormData(form)
  if (body.has('transcript')) body.set('language', 'text')
  form.ariaBusy = 'true'
  const controls = [...form.elements].filter(el => !el.disabled)
  controls.forEach(el => el.disabled = true)
  $('status').textContent = body.has('transcript') ? 'Sending transcript…' : 'Sending video…'
  try {
    const response = await fetch('/api/analyze', {method:'POST', headers:{'X-ReelNote':'1'}, body})
    if (!response.ok) throw Error((await response.json()).error)
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
    let buffer = ''
    for (;;) {
      const {value, done} = await reader.read()
      if (done) throw Error('Processing stopped. Please try again.')
      const lines = (buffer + value).split('\n')
      buffer = lines.pop()
      for (const line of lines) {
        const data = JSON.parse(line)
        if (data.error) throw Error(data.error)
        if (data.result) return show(data.result)
        $('status').textContent = data.stage + '…'
      }
    }
  } catch (err) {
    $('status').textContent = err instanceof TypeError || err instanceof SyntaxError ?
      'Couldn’t reach the video service. Check the server and try again.' : err.message
  } finally {
    controls.forEach(el => el.disabled = false)
    form.ariaBusy = 'false'
  }
}

function normalizeLine(line) {
  return line.replace(/&#x20;|&nbsp;/gi, ' ').replace(/\\([*_#-])/g, '$1')
    .trim().replace(/\\$/, '').replace(/^[-*+•]\s+/, '').trim()
}

function plain(text) {
  return normalizeLine(text).replace(/^#{1,6}\s+/, '')
    .replace(/(\*\*|__|\*|_|\x60)(.+?)\1/g, '$2')
}

function formatNotes(container, content) {
  container.replaceChildren()
  for (const raw of content.split(/\r?\n/)) {
    const line = normalizeLine(raw)
    if (!line || /^([-*_])\1{2,}$/.test(line)) continue
    const heading = /^(?:#{1,6}\s|(?:\*\*|__)[^*_]+(?:\*\*|__):?$)/.test(line)
      || (line.length < 100 && line.endsWith(':'))
    const question = line.endsWith('?') || line.endsWith('?**')
    const row = document.createElement(heading ? 'h4' : 'p')
    if (question) row.className = 'question'
    if (heading) {
      row.textContent = plain(line).replace(/:$/, '')
    } else {
      const parts = line.split(/((?:\*\*|__|\*|\x60)[^*\x60]+?(?:\*\*|__|\*|\x60))/g)
      parts.forEach((part, index) => {
        if (index % 2 === 0) row.append(part)
        else {
          const strong = document.createElement('strong')
          strong.textContent = plain(part)
          row.append(strong)
        }
      })
    }
    container.append(row)
  }
}

let matches = [], selected = -1
function nextMatch() {
  if (!matches.length) return
  matches[selected]?.classList.remove('current')
  selected = (selected + 1) % matches.length
  matches[selected].classList.add('current')
  matches[selected].scrollIntoView({block:'nearest'})
  $('count').textContent = (selected + 1) + '/' + matches.length
}
function searchNotes() {
  const notes = $('notes')
  notes.querySelectorAll('mark').forEach(mark => mark.replaceWith(mark.textContent))
  notes.normalize()
  matches = []
  selected = -1
  const query = $('find').value.trim()
  if (query) {
    const walker = document.createTreeWalker(notes, NodeFilter.SHOW_TEXT)
    const nodes = []
    while (walker.nextNode()) nodes.push(walker.currentNode)
    const pattern = new RegExp(query.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&'), 'gi')
    for (const node of nodes) {
      const fragment = document.createDocumentFragment()
      let start = 0
      for (const match of node.data.matchAll(pattern)) {
        const mark = document.createElement('mark')
        mark.textContent = match[0]
        fragment.append(node.data.slice(start, match.index), mark)
        matches.push(mark)
        start = match.index + match[0].length
      }
      if (start) {
        fragment.append(node.data.slice(start))
        node.replaceWith(fragment)
      }
    }
  }
  $('count').textContent = query ? '0 matches' : ''
  $('next').hidden = matches.length < 2
  nextMatch()
}
$('find').oninput = searchNotes
$('find').onkeydown = event => {
  if (event.key === 'Enter') nextMatch()
}
$('next').onclick = nextMatch

function suggestQuestions() {
  $('prompts').replaceChildren()
  if (!video.token) return
  const topics = [...$('notes').querySelectorAll('h4')].map(el => el.textContent)
    .filter(topic => topic.length < 70 && !/summary|overview|introduction/i.test(topic))
  const prompts = topics.slice(0, 2).map(topic => 'How does the video explain ' + topic + '?')
  prompts.push('What are the main takeaways?')
  for (const question of prompts) {
    const button = document.createElement('button')
    button.textContent = question
    button.onclick = () => {
      chat.querySelector('input').value = question
      chat.requestSubmit()
    }
    $('prompts').append(button)
  }
}

function quizElement(tag, text, className = '') {
  const el = document.createElement(tag)
  el.className = className
  el.textContent = text
  return el
}

async function loadQuiz(result) {
  const panel = $('quiz')
  panel.replaceChildren(quizElement('p', 'Creating questions from your video…'))
  try {
    const response = await fetch('/api/quiz', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({token: result.quizToken})
    })
    const data = await response.json()
    if (video !== result) return
    if (!response.ok) throw Error(data.error)
    renderQuiz(data.questions)
  } catch (err) {
    if (video !== result) return
    const retry = quizElement('button', 'Try again')
    retry.onclick = () => loadQuiz(result)
    panel.replaceChildren(quizElement('p', err.message), retry)
  }
}

function renderQuiz(questions, answers = null) {
  const panel = $('quiz')
  const attempt = document.createElement('form')
  const total = questions.length
  const status = quizElement('h3', '0 of ' + total + ' answered')
  status.setAttribute('aria-live', 'polite')
  attempt.append(status)
  let score = 0
  questions.forEach((item, index) => {
    const group = document.createElement('fieldset')
    group.append(quizElement('legend', (index + 1) + '. ' + plain(item.question)))
    const name = 'question' + index
    const selected = answers ? Number(answers.get(name)) : -1
    const correct = selected === item.answer
    if (correct) score++
    item.options.forEach((option, position) => {
      const label = document.createElement('label')
      const radio = document.createElement('input')
      radio.type = 'radio'
      radio.name = name
      radio.value = position
      radio.required = true
      radio.checked = selected === position
      radio.disabled = Boolean(answers)
      label.append(radio, plain(option))
      if (answers && position === item.answer) label.className = 'right'
      if (answers && position === selected && !correct) label.className = 'wrong'
      group.append(label)
    })
    if (answers) {
      group.append(quizElement('strong', correct ? 'Correct' : 'Correct answer — ' + plain(item.options[item.answer])))
      if (!correct) group.append(quizElement('p', plain(item.explanation)))
    }
    attempt.append(group)
  })
  if (answers) {
    status.textContent = 'Score · ' + score + '/' + total + ' (' + Math.round(100 * score / total) + '%)'
    const retry = quizElement('button', 'Retake quiz', 'primary')
    const fresh = quizElement('button', 'New questions')
    retry.type = fresh.type = 'button'
    retry.onclick = () => renderQuiz(questions)
    fresh.onclick = () => loadQuiz(video)
    attempt.append(retry, fresh)
  } else {
    attempt.append(quizElement('button', 'Submit answers', 'primary'))
    attempt.onchange = () => {
      status.textContent = attempt.querySelectorAll(':checked').length + ' of ' + total + ' answered'
    }
    attempt.onsubmit = event => {
      event.preventDefault()
      renderQuiz(questions, new FormData(attempt))
    }
  }
  panel.replaceChildren(attempt)
  panel.scrollTop = 0
  if (!panel.hidden) status.scrollIntoView({block:'nearest'})
}

function show(result) {
  video = result
  $('home').hidden = true
  $('results').hidden = false
  $('title').textContent = plain(result.title)
  $('warning').textContent = result.warning || ''
  $('views').replaceChildren()
  $('quiz').replaceChildren()
  const insights = [['Action items',result.actions],['Key decisions',result.decisions],['Open questions',result.questions]]
    .filter(([,value]) => value).map(pair => pair[0] + ':\n' + pair[1]).join('\n\n')
  for (const [name, content] of [['Summary',result.summary],['Transcript',result.transcript],['Insights',insights],['Quiz',result.quizToken]]) {
    if (!content) continue
    const tab = document.createElement('button')
    tab.textContent = name
    tab.onclick = () => {
      for (const other of $('views').children) other.ariaPressed = String(tab === other)
      const isQuiz = name === 'Quiz'
      $('quiz').hidden = !isQuiz
      $('notes').hidden = document.querySelector('.tools').hidden = isQuiz
      if (isQuiz) {
        if (!$('quiz').children.length) loadQuiz(result)
        return
      }
      if (name === 'Transcript') $('notes').textContent = content
      else formatNotes($('notes'), content)
      $('find').value = ''
      searchNotes()
      $('notes').scrollTop = 0
      $('copy').lastChild.textContent = 'Copy'
    }
    $('views').append(tab)
  }
  $('views').firstChild.click()
  suggestQuestions()
  chat.hidden = $('clear').hidden = !video.token
  resetMessages()
  window.scrollTo(0,0)
}
$('back').onclick = () => {
  video = null
  $('results').hidden = true
  $('home').hidden = false
  form.reset()
  mode('youtube')
  form.elements.url.focus()
}
$('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText($('notes').innerText)
    $('copy').lastChild.textContent = 'Copied!'
  } catch {
    window.getSelection().selectAllChildren($('notes'))
    $('copy').lastChild.textContent = 'Use manual copy'
  }
}
$('download').onclick = () => {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([$('notes').innerText],{type:'text/plain;charset=utf-8'}))
  a.download = $('views').querySelector('[aria-pressed=true]').textContent+'.txt'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

function resetMessages() {
  chat.reset()
  $('prompts').hidden = false
  $('messages').textContent = video.token ? 'What would you like to know about this video?' : 'Video chat is unavailable. Check the server log.'
}
$('clear').onclick = resetMessages
function message(text, role) {
  const el = document.createElement('div')
  el.className = role
  el.textContent = text
  $('messages').append(el)
  $('messages').scrollTop = $('messages').scrollHeight
  return el
}
chat.onsubmit = async e => {
  e.preventDefault()
  const input = chat.querySelector('input'), question = input.value.trim()
  if (!question) return
  if (!$('messages').children.length) $('messages').replaceChildren()
  $('prompts').hidden = true
  message(question,'user')
  const reply = message('Thinking…','assistant')
  input.value = ''
  input.disabled = chat.querySelector('button').disabled = $('clear').disabled = true
  try {
    const response = await fetch('/api/ask',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({question,token:video.token})})
    const data = await response.json()
    formatNotes(reply, data.answer || data.error)
  } catch { reply.textContent = 'Connection lost. Please try again.' }
  input.disabled = chat.querySelector('button').disabled = $('clear').disabled = false
  $('messages').scrollTop = $('messages').scrollHeight
  if (reply.isConnected) input.focus()
}

// Draw the landscape at the current hero size, keeping the sun and trees round.
function landscape() {
  const canvas = document.querySelector('canvas')
  const w = canvas.clientWidth, h = canvas.clientHeight
  if (!w) return
  const ratio = Math.min(devicePixelRatio,2)
  canvas.width = w*ratio
  canvas.height = h*ratio
  const c = canvas.getContext('2d')
  c.scale(ratio,ratio)
  let seed = 42
  const random = () => (seed = seed*16807 % 2147483647)/2147483647
  c.fillStyle = '#ffc786'
  c.beginPath()
  c.arc(.135*w,.56*h,Math.min(w*.052,82),0,7)
  c.fill()
  c.strokeStyle = '#466561'
  c.lineWidth = 1.7
  for (const [x,y,s] of [[.83,.42,9],[.865,.38,13],[.89,.447,7],[.81,.48,5]]) {
    c.beginPath()
    c.moveTo(x*w-s,y*h-3)
    c.quadraticCurveTo(x*w,y*h-2,x*w,y*h+3)
    c.quadraticCurveTo(x*w,y*h-2,x*w+s,y*h-5)
    c.stroke()
  }
  const layers = ['#c6ded3','#a1cabb','#73ad9e','#428879','#226659','#10483f']
  layers.forEach((color,i) => {
    c.fillStyle = color
    const ridge = x => {
      const t = x/w
      const hills = Math.sin(16*t+i*4)*.042 + Math.sin(32*t+i)*.016 + Math.sin(84*t+i)*.006
      return h*(.49+.08*i+(.45-Math.abs(t-.5))* .57 + hills + (w<780?.1:0))
    }
    c.beginPath()
    c.moveTo(0,h)
    for(let x=0;x<=w;x++) c.lineTo(x,ridge(x)+random()*2)
    c.lineTo(w,h)
    c.fill()
    if(i<2) return
    for(let x=0;x<w;x+=1+random()*i) {
      const y = ridge(x)+5
      const size = (6+random()**3*i*i*4)*(1-Math.min(x,w-x)/w)**5
      if(y>h+size) continue
      c.beginPath()
      c.moveTo(x,y-size)
      for(let j=1;j<=7;j++) {
        const r = size*j*.026, top = y-size+j*size/7
        c.lineTo(x+r,top)
        c.lineTo(x+r*.4,top-r*.28)
      }
      for(let j=7;j>0;j--) {
        const r = size*j*.026, top = y-size+j*size/7
        c.lineTo(x-r,top)
        c.lineTo(x-r*.4,top-r*.28)
      }
      c.fill()
    }
  })
}
new ResizeObserver(landscape).observe(document.querySelector('.hero'))
