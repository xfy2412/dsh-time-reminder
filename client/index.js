// dsh-time-reminder — 浏览器半边：会话头部工具区一枚小钟，悬停展开「时间 + 两块面板」的卡片。
//
// 契约与已装的 dsh-ssh-remote 一致（照抄其形态，因为它是本机跑通了的实例）：
//   · 产物由 `dsh.client` 清单加载，入口是 package.json 的 `exports["./client"]`；
//   · 本文件不参与 TypeScript 构建：`scripts/build.mjs` 只处理 `src/`，这里是手写 JS；
//   · 只 require('react')，槽位服务经 apply(ctx) 的 ctx 拿到；
//   · 会话作用域的槽位把框架解析好的 `sessionId` 作为 props 传入；模式/计时器/倒计时都是
//     "每会话"的，所以读写都带上它；
//   · 不用 title 属性：浏览器会弹原生提示框，与卡片内容重复（实测踩过）。
//
// 布局：`[计时器][倒计时][时钟 + 模式]` 一排，卡片**锚定小钟右缘、向左生长**（小钟在会话头部
// 靠右，向右长会顶出视口）。两块各 3×3 网格、每页 9 个：计时器只读（不给暂停/修改，免得模型
// 对基线变动感到困惑），倒计时用圆环显示已过比例、环内写剩余时间；右键删除、＋新建。
window.__ModuleLoader__.load({
  id: 'dsh-time-reminder',
  factory: function (require) {
    var React = require('react')
    var useCallback = React.useCallback
    var useEffect = React.useEffect
    var useRef = React.useRef
    var useState = React.useState

    function h(type, props) {
      var children = Array.prototype.slice.call(arguments, 2)
      return React.createElement.apply(React, [type, props].concat(children))
    }

    var HIDE_DELAY_MS = 150
    var WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
    var PER_PAGE = 9
    /** 必须与宿主 `src/index.ts` 的 API_PREFIX 一致。 */
    var API = '/time-reminder/api'

    var MODES = [
      { id: 'off', label: '关闭', effect: '不自动注入读数' },
      { id: 'cron', label: '定时', effect: '跨过计划时刻时注入一次' },
      { id: 'turn', label: '每轮', effect: '每轮第一步注入一次' },
      { id: 'fine', label: '每步', effect: '每一步都注入一次' },
    ]

    var S = {
      wrap: { position: 'relative', display: 'inline-flex', alignItems: 'center' },
      chip: {
        display: 'inline-flex', alignItems: 'center', gap: 4, padding: '1px 8px',
        border: '1px solid var(--dsw-alias-border-l1,#88888866)', borderRadius: 999,
        background: 'transparent', color: 'var(--dsw-alias-label-secondary,#999)',
        cursor: 'default', font: 'inherit', fontSize: 12, lineHeight: 1.8, whiteSpace: 'nowrap',
      },
      chipOn: { color: 'var(--dsw-alias-label-primary,inherit)', borderColor: 'var(--dsw-alias-label-secondary,#999)' },
      card: {
        position: 'fixed', zIndex: 2000, display: 'flex', gap: 10, alignItems: 'flex-start',
        maxWidth: 'min(92vw, 760px)', boxSizing: 'border-box', padding: '8px 10px',
        background: 'var(--dsw-alias-bg-layer-1,#1f1f1f)',
        border: '1px solid var(--dsw-alias-border-l1,#88888866)', borderRadius: 10,
        boxShadow: '0 8px 28px rgba(0,0,0,.4)',
        font: 'inherit', fontSize: 12, color: 'var(--dsw-alias-label-primary,inherit)', textAlign: 'left',
      },
      main: { flex: '0 0 auto', width: 236 },
      block: { width: 212, flex: '0 0 auto' },
      blockhead: { display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 },
      title: { color: 'var(--dsw-alias-label-secondary,#999)' },
      spacer: { flex: '1 1 auto' },
      pager: { display: 'flex', alignItems: 'center', gap: 4, color: 'var(--dsw-alias-label-secondary,#999)' },
      pg: { cursor: 'pointer', padding: '0 3px', borderRadius: 4 },
      clockline: { display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' },
      time: { fontSize: 20, fontWeight: 600, letterSpacing: '.02em', fontVariantNumeric: 'tabular-nums' },
      sub: { color: 'var(--dsw-alias-label-secondary,#999)', whiteSpace: 'nowrap' },
      divider: { height: 1, background: 'var(--dsw-alias-border-l1,#88888866)', margin: '8px 0' },
      section: { color: 'var(--dsw-alias-label-secondary,#999)', marginBottom: 5 },
      group: { display: 'flex', gap: 4 },
      seg: {
        flex: '1 1 0', padding: '3px 0', textAlign: 'center', cursor: 'pointer',
        border: '1px solid var(--dsw-alias-border-l1,#88888866)', borderRadius: 6,
        background: 'transparent', color: 'var(--dsw-alias-label-secondary,#bbb)', font: 'inherit', fontSize: 12,
      },
      segOn: {
        background: 'var(--dsw-alias-bg-layer-2,#333)', color: 'var(--dsw-alias-label-primary,#fff)',
        borderColor: 'var(--dsw-alias-label-secondary,#999)',
      },
      note: { marginTop: 6, color: 'var(--dsw-alias-label-secondary,#999)', whiteSpace: 'normal', lineHeight: 1.5 },
      error: { marginTop: 6, color: 'var(--dsw-alias-label-error,#e66)', whiteSpace: 'normal', lineHeight: 1.5 },
      row: { display: 'flex', gap: 4, marginTop: 6, flexWrap: 'wrap' },
      input: {
        minWidth: 0, boxSizing: 'border-box', padding: '3px 6px', font: 'inherit', fontSize: 12,
        border: '1px solid var(--dsw-alias-border-l1,#88888866)', borderRadius: 6,
        background: 'var(--dsw-alias-bg-layer-2,#2a2a2a)', color: 'var(--dsw-alias-label-primary,inherit)',
      },
      grow: { flex: '1 1 auto' },
      btn: {
        flex: '0 0 auto', padding: '3px 8px', cursor: 'pointer', borderRadius: 6,
        border: '1px solid var(--dsw-alias-border-l1,#88888866)', background: 'transparent',
        color: 'var(--dsw-alias-label-primary,inherit)', font: 'inherit', fontSize: 12,
      },
      grid: { display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 },
      tile: {
        height: 64, padding: 4, display: 'flex', flexDirection: 'column', alignItems: 'center',
        justifyContent: 'center', gap: 3, overflow: 'hidden', cursor: 'default', userSelect: 'none',
        background: 'var(--dsw-alias-bg-layer-2,#2a2a2a)', border: '1px solid var(--dsw-alias-border-l1,#88888866)',
        borderRadius: 8,
      },
      tileName: { maxWidth: '100%', fontSize: 11, color: 'var(--dsw-alias-label-secondary,#999)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      tileValue: { fontSize: 13, fontWeight: 600, fontVariantNumeric: 'tabular-nums' },
      ringWrap: { position: 'relative', width: 44, height: 44 },
      ringInner: {
        position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
        fontSize: 11, fontWeight: 600, fontVariantNumeric: 'tabular-nums',
      },
      empty: {
        color: 'var(--dsw-alias-label-secondary,#999)', padding: '14px 4px', textAlign: 'center',
        border: '1px dashed var(--dsw-alias-border-l1,#88888866)', borderRadius: 8,
      },
      pop: {
        position: 'fixed', zIndex: 2100, minWidth: 132, padding: '6px 8px',
        background: 'var(--dsw-alias-bg-layer-2,#2a2a2a)', border: '1px solid var(--dsw-alias-label-secondary,#999)',
        borderRadius: 8, boxShadow: '0 6px 20px rgba(0,0,0,.5)', fontSize: 12,
      },
      popRow: { display: 'flex', gap: 6, marginTop: 6 },
      danger: { color: 'var(--dsw-alias-label-error,#e66)', borderColor: 'var(--dsw-alias-label-error,#e66)' },
    }

    function pad2(value) { return value < 10 ? '0' + value : '' + value }

    /** 已过时长：与宿主 reading.ts 的粗粒度一致（天/时优先）。 */
    function fmtElapsed(ms) {
      var s = Math.max(0, Math.floor(ms / 1000))
      var d = Math.floor(s / 86400), hr = Math.floor((s % 86400) / 3600)
      var m = Math.floor((s % 3600) / 60), sec = s % 60
      if (d > 0) return d + 'd' + hr + 'h'
      if (hr > 0) return hr + 'h' + pad2(m) + 'm'
      if (m > 0) return m + 'm' + pad2(sec) + 's'
      return sec + 's'
    }

    /** 环内数字：剩余时间的紧凑写法（超过一小时用分钟更好读）。 */
    function fmtRemaining(ms) {
      var s = Math.max(0, Math.floor(ms / 1000))
      if (s >= 3600) return Math.round(s / 60) + 'm'
      if (s >= 60) return Math.floor(s / 60) + 'm' + pad2(s % 60)
      return s + 's'
    }

    function clockIcon() {
      return h('svg', {
        width: 13, height: 13, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
        strokeWidth: 2, strokeLinecap: 'round', 'aria-hidden': 'true',
      }, h('circle', { cx: 12, cy: 12, r: 9 }), h('path', { d: 'M12 7v5l3 2' }))
    }

    /** 倒计时圆环：已过比例决定弧长，环内是剩余时间。 */
    function ring(firesAt, setAt, now, key) {
      var total = Math.max(1, firesAt - setAt)
      var done = Math.min(1, Math.max(0, (now - setAt) / total))
      var r = 18, c = 2 * Math.PI * r
      var stroke = done > 0.85 ? 'var(--dsw-alias-label-error,#e66)' : '#6ea8fe'
      return h('div', { style: S.ringWrap, key: key },
        h('svg', { width: 44, height: 44, viewBox: '0 0 44 44', style: { display: 'block', transform: 'rotate(-90deg)' } },
          h('circle', { cx: 22, cy: 22, r: r, fill: 'none', stroke: 'var(--dsw-alias-border-l1,#88888866)', strokeWidth: 4 }),
          h('circle', {
            cx: 22, cy: 22, r: r, fill: 'none', stroke: stroke, strokeWidth: 4,
            strokeLinecap: 'round', strokeDasharray: c.toFixed(1), strokeDashoffset: (c * (1 - done)).toFixed(1),
          }),
        ),
        h('div', { style: S.ringInner }, fmtRemaining(firesAt - now)),
      )
    }

    /** 会话头部工具区的小钟：时间、模式，以及本会话的计时器与倒计时。 */
    function ClockUtility(props) {
      var sessionId = props && props.sessionId ? String(props.sessionId) : ''
      var wrapRef = useRef(null)
      var hideTimer = useRef(null)
      var opened = useState(false)
      var open = opened[0]
      var setOpen = opened[1]
      var clock = useState(function () { return new Date() })
      var now = clock[0]
      var setNow = clock[1]
      var placed = useState(null)
      var pos = placed[0]
      var setPos = placed[1]
      var infoState = useState(null)
      var info = infoState[0]
      var setInfo = infoState[1]
      var cronState = useState('')
      var cronText = cronState[0]
      var setCronText = cronState[1]
      var pagesState = useState({ counter: 1, countdown: 1 })
      var pages = pagesState[0]
      var setPages = pagesState[1]
      var formState = useState(null)
      var form = formState[0]
      var setForm = formState[1]
      var popState = useState(null)
      var pop = popState[0]
      var setPop = popState[1]
      var errorState = useState(null)
      var error = errorState[0]
      var setError = errorState[1]
      var busyState = useState(false)
      var busy = busyState[0]
      var setBusy = busyState[1]

      // 只在展开时走秒。
      useEffect(function () {
        if (!open) return undefined
        var id = setInterval(function () { setNow(new Date()) }, 1000)
        return function () { clearInterval(id) }
      }, [open])

      useEffect(function () {
        return function () { if (hideTimer.current) clearTimeout(hideTimer.current) }
      }, [])

      var load = useCallback(function () {
        if (sessionId === '') return
        fetch(API + '/state?sessionId=' + encodeURIComponent(sessionId))
          .then(function (res) { return res.json() })
          .then(function (body) {
            if (body && body.ok) {
              setInfo(body.value)
              if (body.value.cron) setCronText(body.value.cron)
              setError(null)
            } else setError(body && body.error ? body.error.message : '读取失败')
          })
          .catch(function () { setError('宿主 API 不可用') })
      }, [sessionId])

      // 每次展开重读一次：模式/计时器可能刚被工具、或被另一个页面改过。
      useEffect(function () {
        if (!open) return undefined
        load()
        return undefined
      }, [open, load])

      var post = useCallback(function (path, payload, done) {
        if (sessionId === '' || busy) return
        setBusy(true)
        fetch(API + path, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(Object.assign({ sessionId: sessionId }, payload)),
        })
          .then(function (res) { return res.json() })
          .then(function (body) {
            setBusy(false)
            if (body && body.ok) { done(body.value); setError(null) }
            else setError(body && body.error ? body.error.message : '保存失败')
          })
          .catch(function () { setBusy(false); setError('宿主 API 不可用') })
      }, [sessionId, busy])

      var selectMode = useCallback(function (mode) {
        post('/mode', { mode: mode }, function (value) {
          setInfo(function (prev) {
            return Object.assign({}, prev, { mode: value.mode, cron: value.cron, pending: true, effect: value.effect })
          })
          if (value.cron) setCronText(value.cron)
        })
      }, [post])

      var saveCron = useCallback(function () {
        var expression = String(cronText || '').trim()
        if (expression === '') { setError('计划表达式不能为空'); return }
        post('/mode', { mode: 'cron', cron: expression }, function (value) {
          setInfo(function (prev) {
            return Object.assign({}, prev, { mode: value.mode, cron: value.cron, pending: true, effect: value.effect })
          })
        })
      }, [post, cronText])

      var submitForm = useCallback(function () {
        if (form === null) return
        var name = String(form.name || '').trim()
        if (name === '') { setForm(Object.assign({}, form, { error: '名字不能为空' })); return }
        if (form.which === 'counter') {
          // inject: true —— 用户从头部建的计时器默认让它跟读数一起进模型上下文（通知里也这么写）。
          post('/counter', { action: 'start', name: name, note: form.note || undefined, inject: true }, function (value) {
            setInfo(function (prev) {
              var list = ((prev && prev.counters) || []).concat([value.record])
              setPages(function (p) { return Object.assign({}, p, { counter: Math.ceil(list.length / PER_PAGE) }) })
              return Object.assign({}, prev, { counters: list })
            })
            setForm(null)
          })
          return
        }
        post('/countdown', { action: 'start', name: name, in: String(form.duration || '15m').trim(), note: form.note || undefined }, function (value) {
          setInfo(function (prev) {
            var list = ((prev && prev.countdowns) || []).concat([value.record])
            setPages(function (p) { return Object.assign({}, p, { countdown: Math.ceil(list.length / PER_PAGE) }) })
            return Object.assign({}, prev, { countdowns: list })
          })
          setForm(null)
        })
      }, [form, post])

      var removeItem = useCallback(function (which, name) {
        // 用工具自己的动作词：计数器是 remove，倒计时是 cancel。
        post(which === 'counter' ? '/counter' : '/countdown', {
          action: which === 'counter' ? 'remove' : 'cancel',
          name: name,
        }, function () {
          setInfo(function (prev) {
            if (which === 'counter') {
              return Object.assign({}, prev, { counters: ((prev && prev.counters) || []).filter(function (item) { return item.name !== name }) })
            }
            return Object.assign({}, prev, { countdowns: ((prev && prev.countdowns) || []).filter(function (item) { return item.name !== name }) })
          })
          setPop(null)
        })
      }, [post])

      function show() {
        if (hideTimer.current) { clearTimeout(hideTimer.current); hideTimer.current = null }
        var chip = wrapRef.current
        if (chip) {
          var rect = chip.getBoundingClientRect()
          // 锚定右缘：小钟在会话头部靠右，卡片向左生长才不会顶出视口。
          setPos({ top: rect.bottom + 6, right: Math.max(8, window.innerWidth - rect.right) })
        }
        setNow(new Date())
        setOpen(true)
      }

      function scheduleHide() {
        if (hideTimer.current) clearTimeout(hideTimer.current)
        hideTimer.current = setTimeout(function () { setOpen(false); setPop(null) }, HIDE_DELAY_MS)
      }

      var zone = '本机时区'
      try { zone = Intl.DateTimeFormat().resolvedOptions().timeZone || zone } catch (ignored) { /* 保留兜底文案 */ }

      var current = info && info.mode ? info.mode : null
      var effect = info && info.effect ? info.effect : ''
      var counters = (info && info.counters) || []
      var countdowns = (info && info.countdowns) || []
      var stamp = now.getTime()

      function pager(which, total) {
        var count = Math.max(1, Math.ceil(total / PER_PAGE))
        var currentPage = Math.min(pages[which] || 1, count)
        return h('span', { style: S.pager, key: 'pager' },
          h('span', {
            style: currentPage <= 1 ? Object.assign({}, S.pg, { opacity: 0.35, cursor: 'default' }) : S.pg,
            onClick: function () { if (currentPage > 1) setPages(function (p) { return Object.assign({}, p, { [which]: currentPage - 1 }) }) },
          }, '‹'),
          h('span', null, currentPage + '/' + count),
          h('span', {
            style: currentPage >= count ? Object.assign({}, S.pg, { opacity: 0.35, cursor: 'default' }) : S.pg,
            onClick: function () { if (currentPage < count) setPages(function (p) { return Object.assign({}, p, { [which]: currentPage + 1 }) }) },
          }, '›'),
        )
      }

      function newForm(which) {
        return h('div', { style: S.row, key: 'form' },
          h('input', {
            style: Object.assign({}, S.input, { flex: '2 1 70px' }),
            placeholder: which === 'counter' ? '计时器名字' : '倒计时名字',
            value: form.name,
            onChange: function (event) { setForm(Object.assign({}, form, { name: event.target.value })) },
          }),
          h('input', {
            style: Object.assign({}, S.input, { flex: '1 1 46px' }),
            placeholder: which === 'counter' ? '备注' : '15m',
            value: which === 'counter' ? (form.note || '') : (form.duration || ''),
            onChange: function (event) {
              setForm(which === 'counter'
                ? Object.assign({}, form, { note: event.target.value })
                : Object.assign({}, form, { duration: event.target.value }))
            },
            onKeyDown: function (event) { if (event.key === 'Enter') submitForm() },
          }),
          h('span', { style: S.btn, role: 'button', onClick: submitForm }, '建立'),
          h('span', { style: S.btn, role: 'button', onClick: function () { setForm(null) } }, '取消'),
          form.error ? h('div', { style: Object.assign({}, S.error, { width: '100%' }) }, form.error) : null,
        )
      }

      function block(which, title, items) {
        var count = Math.max(1, Math.ceil(items.length / PER_PAGE))
        var currentPage = Math.min(pages[which] || 1, count)
        var slice = items.slice((currentPage - 1) * PER_PAGE, currentPage * PER_PAGE)
        var creating = form !== null && form.which === which
        return h('div', { style: S.block, key: which },
          h('div', { style: S.blockhead },
            h('span', { style: S.title }, title + '（' + items.length + '）'),
            h('span', { style: S.spacer }),
            pager(which, items.length),
            h('span', {
              style: S.btn,
              role: 'button',
              onClick: function () { setForm({ which: which, name: '', duration: '15m', note: '' }); setPop(null) },
            }, '＋新建'),
          ),
          creating ? newForm(which) : null,
          items.length === 0 && !creating
            ? h('div', { style: S.empty }, which === 'counter' ? '还没有计时器' : '还没有倒计时')
            : h('div', { style: S.grid }, slice.map(function (item) {
              var name = item.name
              return h('div', {
                key: name,
                style: S.tile,
                onContextMenu: function (event) {
                  event.preventDefault()
                  setPop({
                    which: which,
                    name: name,
                    x: Math.min(event.clientX, window.innerWidth - 150),
                    y: Math.min(event.clientY + 4, window.innerHeight - 80),
                  })
                },
              },
              which === 'counter'
                ? [h('span', { style: S.tileName, key: 'n' }, name),
                  h('span', { style: S.tileValue, key: 'v' }, fmtElapsed(stamp - item.startedAt))]
                : [ring(item.firesAt, item.setAt, stamp, 'ring'),
                  h('span', { style: S.tileName, key: 'n' }, name + (item.onFire === 'inject' ? ' ·静' : ''))],
              )
            })),
        )
      }

      var mainPanel = h('div', { style: S.main, key: 'main' },
        h('div', { style: S.clockline },
          h('span', { style: S.time }, pad2(now.getHours()) + ':' + pad2(now.getMinutes()) + ':' + pad2(now.getSeconds())),
          h('span', { style: S.sub }, now.getFullYear() + '-' + pad2(now.getMonth() + 1) + '-' + pad2(now.getDate()) + ' ' + WEEKDAYS[now.getDay()]),
          h('span', { style: S.sub }, zone),
        ),
        h('div', { style: S.divider }),
        sessionId === ''
          ? h('div', { style: S.note }, '未取到会话 id，无法读写时间提醒设置。')
          : h('div', null,
            h('div', { style: S.section }, '时间提醒推送模式'),
            h('div', { style: S.group }, MODES.map(function (mode) {
              var on = current === mode.id
              return h('span', {
                key: mode.id,
                style: on ? Object.assign({}, S.seg, S.segOn) : S.seg,
                role: 'button',
                'aria-pressed': on ? 'true' : 'false',
                onClick: function () { selectMode(mode.id) },
              }, mode.label)
            })),
            effect ? h('div', { style: S.note }, effect) : null,
            current === 'cron'
              ? h('div', null,
                h('div', { style: S.row },
                  h('input', {
                    style: Object.assign({}, S.input, S.grow),
                    value: cronText,
                    spellCheck: false,
                    'aria-label': 'cron 计划表达式',
                    onChange: function (event) { setCronText(event.target.value) },
                    onKeyDown: function (event) { if (event.key === 'Enter') saveCron() },
                  }),
                  h('span', { style: S.btn, role: 'button', onClick: saveCron }, busy ? '…' : '保存'),
                ),
                h('div', { style: S.note }, '五分钟粒度，例：0 0 * * *（每天 0 点）'),
              )
              : null,
            info && info.pending ? h('div', { style: S.note }, '已请求，将在下一步生效') : null,
          ),
        error ? h('div', { style: S.error }, String(error)) : null,
        h('div', { style: S.note }, '由 dsh-time-reminder 提供'),
      )

      return h('span', { ref: wrapRef, style: S.wrap, onMouseEnter: show, onMouseLeave: scheduleHide },
        h('span', {
          style: open ? Object.assign({}, S.chip, S.chipOn) : S.chip,
          role: 'img',
          'aria-label': '当前时间与时间提醒',
        }, clockIcon()),
        open && pos
          ? h('div', {
            style: Object.assign({}, S.card, { top: pos.top, right: pos.right }),
            onMouseEnter: show,
            onMouseLeave: scheduleHide,
          },
          block('counter', '计时器', counters),
          block('countdown', '倒计时', countdowns),
          mainPanel,
          )
          : null,
        pop
          ? h('div', { style: Object.assign({}, S.pop, { top: pop.y, left: pop.x }) },
            '删除「' + pop.name + '」？',
            h('div', { style: S.popRow },
              h('span', {
                style: Object.assign({}, S.btn, S.danger, { flex: '1 1 0', textAlign: 'center' }),
                role: 'button',
                onClick: function () { removeItem(pop.which, pop.name) },
              }, '删除'),
              h('span', {
                style: Object.assign({}, S.btn, { flex: '1 1 0', textAlign: 'center' }),
                role: 'button',
                onClick: function () { setPop(null) },
              }, '取消'),
            ),
          )
          : null,
      )
    }

    return {
      inject: ['slots'],
      apply: function (ctx) {
        // 与 SSH 胶囊同一排（order 116），我们排在它右边。
        ctx.slots.inject('conversation.session.header.utilities', function () {
          return ctx.slots.register(
            { name: 'conversation.session.header.utilities', id: 'time-reminder', order: 118, label: '时间' },
            ClockUtility,
          )
        })
      },
    }
  },
})
