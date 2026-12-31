/* global window */

/**
 * 会话清理（会话类型 × 动作）— 浏览器半侧（配置界面）。
 *
 * 宿主半侧 index.js 用 schemastery 声明了 .volatile() 字段（含嵌套的
 * types.<type>.<action>），因此 dsh-settings 的 describe() 会为条目
 * `dsh-session-cleaner` 暴露一个可写表单；这里通过 ctx.configForms.get(ENTRY_ID)
 * 拿同一份表单，嵌套字段用 path: ['types', 'task', 'archive'] 写入。
 *
 * 注册三个座位：
 *   1) settings.section                        —— 设置面板里的独立页（用户最容易找到的地方）
 *   2) plugins.bundle.config (key=包名)        —— 插件页「本包配置」
 *   3) plugins.row.config (key=包名#行id)      —— 插件行详情页
 */
window.__ModuleLoader__.load({
  id: 'dsh-session-cleaner',

  factory(require) {
    const React = require('react')

    const h = React.createElement

    const NS = 'dsh-session-cleaner'

    // 等于 package.json 的 name，也是 cordis.patch.yml 里的行 id / 设置命名空间。
    const ENTRY_ID = 'dsh-session-cleaner'

    // cordis.patch.yml 里 insert 的行 id（plugins.row.config 的 key = `<包名>#<行 id>`）。
    const ROW_ID = 'dsh-session-cleaner'

    // 宿主日志路由（同源相对路径，由 DSH Connection 层鉴权）。
    const LOG_ENDPOINT = 'api/dsh-session-cleaner/logs'
    const RUN_ENDPOINT = 'api/dsh-session-cleaner/run'
    const LOG_REFRESH_MS = 10000

    // 三个可清理的会话类型，顺序即界面顺序。
    const TYPES = ['task', 'automation', 'im']

    const DEFAULTS = {
      enabled: true,
      checkIntervalMinutes: 1440,
      types: {
        // 普通任务会话：只删除，不归档；默认 7 天归档 / 30 天删除。
        task: { archive: false, delete: true, archiveAfterDays: 7, deleteAfterDays: 30 },
        // 定时任务会话：归档 + 删除。
        automation: { archive: true, delete: true, archiveAfterDays: 7, deleteAfterDays: 30 },
        // IM / 小艺会话：归档 + 删除。
        im: { archive: true, delete: true, archiveAfterDays: 7, deleteAfterDays: 30 },
      },
    }

    // 常驻规则行（永久生效，与开关无关）。
    const RULES = ['rule1', 'rule2', 'rule3']

    const TYPE_KEYS = ['archive', 'delete', 'archiveAfterDays', 'deleteAfterDays']

    const LIMITS = {
      days: { min: 1, max: 3650 },
      checkIntervalMinutes: { min: 1, max: 1440 },
    }

    const DICTIONARIES = {
      zh: {
        nav: '会话清理',
        title: '会话自动清理',
        intro:
          '按会话类型分别选择动作。归档 = 把会话移入归档区（数据还在，可随时恢复）；删除 = 移除归档会话的日志与投影缓存（附件是共享文件，永不删除）。删除只作用于归档区里的会话。',
        loading: '正在读取配置…',
        unavailable: '当前无法读取或修改该插件的配置。',
        saving: '保存中…',
        saved: '已保存',
        saveFailed: '保存失败',
        reset: '恢复默认值',
        enabled: '启用自动清理',
        enabledHint: '关闭后不再归档或删除任何会话（定时器仍在，只是不再动手）。',
        typesTitle: '会话类型 × 动作',
        typesHint: '每种类型可单独设置归档/删除的开关和天数；两个开关都不选 = 该类会话永不清理；只勾删除 = 只删除已被归档的该类会话。',
        colArchive: '归档',
        colDelete: '删除',
        type_task: '任务会话',
        type_taskHint: '普通对话 / 只以 session- 开头的交互会话。',
        type_automation: '定时会话',
        type_automationHint: '定时任务运行时生成的 dsh-automation-session-* 会话。',
        type_im: '频道会话',
        type_imHint: 'IM / 频道（dsh-im-session-*、im:*）与小艺监听（xiaoyi-listen-*）会话。',
        neverTouched: '子智能体会话（subagent）与未知前缀的会话永不会被清理；已收藏（置顶）的会话同样永不清理。',
        checkIntervalMinutes: '扫描间隔（分钟）',
        checkIntervalMinutesHint: '清理服务多久检查一次，默认 1440 分钟（每天一次）。',
        invalidRange: '删除天数不能小于归档天数，否则该类型的清理会被跳过。',
        noAction: '所有会话类型的动作都关掉了，清理不会做任何事。',
        rulesTitle: '永久规则（不受上面的开关影响）',
        rule1: '未被归档的会话永远不会被删除 —— 删除只从归档区里删。',
        rule2: '已收藏（置顶）的会话永远不归档、也永不删除 —— 收藏即等于永久保留。',
        rule3: '子智能体会话与未知前缀的会话永不被清理；仍在运行或已打开的会话本轮跳过。',
        deleteOnlyArchived: '删除只从归档区删除：只有已被归档、且没有被收藏的会话才会被删；从未归档的会话（包括没勾归档的类型）即使到了删除天数也不会被清理。',
        typeDeleteOnly: '只勾「删除」未勾「归档」：未归档的这类会话永远不会被清理（删除只作用于已归档会话）。',
        markArchive: '归档 {days} 天',
        markDelete: '删除 {days} 天',
        summary: '每 {interval} 分钟扫描 · ',
        summaryTypes: '（{types}）',
        summaryOn: '已启用',
        summaryOff: '已停用',
        days: '天',
        minutes: '分钟',
        dash: '—',
        logTitle: '清理日志',
        logHint: '显示最近的清理日志（每 10 秒自动刷新），用来确认清理服务是否正常运行。',
        logRefresh: '刷新',
        logRunNow: '立即扫描',
        logRunning: '扫描中…',
        logConfirmRun: '立即执行一次清理扫描？将按当前配置归档或删除会话。',
        logStatus: '扫描器{armed} · 上次扫描：{last} · 下次扫描：{next}',
        logArmed: '运行中',
        logStopped: '未启动',
        logNever: '暂无',
        logLoading: '正在读取日志…',
        logEmpty: '还没有日志。插件启动 60 秒后会进行首次扫描。',
        logFailed: '读取日志失败',
        logFile: '日志文件：{file}',
      },
      en: {
        nav: 'Session cleanup',
        title: 'Automatic session cleanup',
        intro:
          'Choose an action per session type. Archive = move the session into the archive (the data stays and can be restored); delete = remove an archived session’s log and projection cache (attachments are shared files and are never deleted). Deleting only ever removes sessions from the archive.',
        loading: 'Loading configuration…',
        unavailable: 'This plugin’s configuration cannot be read or written right now.',
        saving: 'Saving…',
        saved: 'Saved',
        saveFailed: 'Save failed',
        reset: 'Restore defaults',
        enabled: 'Enable automatic cleanup',
        enabledHint: 'When off, nothing is archived or deleted (the timer keeps running).',
        typesTitle: 'Session types × actions',
        typesHint: 'Each type has its own archive/delete switches and day counts; both switches off = never clean that type; delete only = only delete sessions of that type that are already archived.',
        colArchive: 'Archive',
        colDelete: 'Delete',
        type_task: 'Task sessions',
        type_taskHint: 'Ordinary interactive chats (ids starting with session-).',
        type_automation: 'Scheduled sessions',
        type_automationHint: 'Sessions created by scheduled runs (dsh-automation-session-*).',
        type_im: 'Channel sessions',
        type_imHint: 'IM / channel sessions (dsh-im-session-*, im:*) and XiaoYi listen sessions (xiaoyi-listen-*).',
        neverTouched: 'Subagent sessions and unknown id prefixes are never touched; favorited (pinned) sessions are never cleaned either.',
        checkIntervalMinutes: 'Scan interval (minutes)',
        checkIntervalMinutesHint: 'How often the sweeper runs; default 1440 minutes (once a day).',
        invalidRange: 'Delete days must be greater than or equal to archive days, otherwise that type is skipped.',
        noAction: 'Every session type has both actions off, so the sweep does nothing.',
        rulesTitle: 'Permanent rules (independent of the switches above)',
        rule1: 'Sessions that were never archived are never deleted — deletion only removes from the archive.',
        rule2: 'Favorited (pinned) sessions are never archived and never deleted — a favorite is kept forever.',
        rule3: 'Subagent sessions and unknown id prefixes are never touched; sessions still running or open are skipped this round.',
        deleteOnlyArchived: 'Delete only removes from the archive: only archived sessions that are not favorited are removed; sessions that were never archived (including types without archiving) stay untouched even past the delete threshold.',
        typeDeleteOnly: 'Delete is on but archive is off: unarchived sessions of this type will never be cleaned (delete only applies to archived sessions).',
        markArchive: 'archive {days}d',
        markDelete: 'delete {days}d',
        summary: 'scan every {interval}m · ',
        summaryTypes: ' ({types})',
        summaryOn: 'enabled',
        summaryOff: 'disabled',
        days: 'd',
        minutes: 'm',
        dash: '—',
        logTitle: 'Cleanup log',
        logHint: 'Recent cleanup log lines (auto-refreshed every 10 seconds) to confirm the sweeper is working.',
        logRefresh: 'Refresh',
        logRunNow: 'Scan now',
        logRunning: 'Scanning…',
        logConfirmRun: 'Run a cleanup sweep now? It will archive or delete sessions according to the current settings.',
        logStatus: 'Sweeper {armed} · last scan: {last} · next scan: {next}',
        logArmed: 'running',
        logStopped: 'stopped',
        logNever: 'none',
        logLoading: 'Reading log…',
        logEmpty: 'No log yet. The first scan runs 60 seconds after the plugin starts.',
        logFailed: 'Failed to read the log',
        logFile: 'Log file: {file}',
      },
    }

    const tokens = {
      text: 'var(--dsw-alias-label-primary, currentColor)',
      secondary: 'var(--dsw-alias-label-secondary, currentColor)',
      caption: 'var(--dsw-alias-label-caption, var(--dsw-alias-label-tertiary, currentColor))',
      tertiary: 'var(--dsw-alias-label-tertiary, currentColor)',
      border: 'var(--dsw-alias-border-l2, var(--dsw-alias-border-l3, rgba(127,127,127,.35)))',
      borderStrong: 'var(--dsw-alias-border-l3, rgba(127,127,127,.45))',
      cardFill: 'var(--dsw-alias-settings-card-fill, var(--dsw-alias-interactive-bg-secondary, transparent))',
      cardStroke: 'var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l1, transparent))',
      accent: 'var(--dsw-alias-state-business-primary, #4d6bfe)',
      success: 'var(--dsw-alias-state-success-primary, #2ea043)',
      error: 'var(--dsw-alias-state-error-primary, #e5534b)',
      radiusMd: 'var(--dsw-radius-md, 8px)',
      radiusLg: 'var(--dsw-radius-xl, 12px)',
    }

    const styles = {
      page: {
        maxWidth: 720,
        color: tokens.text,
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
      },
      title: { margin: 0, fontSize: 16, fontWeight: 500, lineHeight: '24px' },
      intro: { margin: 0, fontSize: 14, lineHeight: '22px', color: tokens.tertiary },
      notice: {
        margin: 0,
        padding: '10px 14px',
        borderRadius: tokens.radiusLg,
        border: '0.5px solid ' + tokens.border,
        background: tokens.cardFill,
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
      },
      noticeTitle: { fontSize: 13, lineHeight: '20px', fontWeight: 500, color: tokens.text },
      noticeList: { margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 4 },
      noticeItem: { fontSize: 13, lineHeight: '20px', color: tokens.secondary },
      card: {
        border: '0.5px solid ' + tokens.cardStroke,
        background: tokens.cardFill,
        borderRadius: tokens.radiusLg,
        padding: '12px 14px',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
      },
      sectionTitle: { margin: '2px 0 0', fontSize: 13, fontWeight: 500, lineHeight: '20px', color: tokens.secondary },
      row: { display: 'flex', alignItems: 'center', gap: 12, minWidth: 0, flexWrap: 'wrap' },
      rowText: { display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0, flex: '1 1 160px' },
      label: { fontSize: 14, lineHeight: '22px', fontWeight: 400 },
      hint: { fontSize: 12, lineHeight: '18px', color: tokens.caption },
      control: { display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0, marginLeft: 'auto' },
      matrix: { display: 'flex', flexDirection: 'column', gap: 8 },
      matrixHead: { display: 'flex', alignItems: 'center', gap: 12 },
      matrixHeadLabel: { flex: '1 1 auto', fontSize: 12, lineHeight: '18px', color: tokens.caption },
      matrixHeadCell: { flex: '0 0 56px', textAlign: 'center', fontSize: 12, lineHeight: '18px', color: tokens.caption },
      matrixRow: { display: 'flex', alignItems: 'center', gap: 12 },
      typeRow: {
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        flexWrap: 'wrap',
        paddingTop: 8,
        borderTop: '0.5px solid ' + tokens.border,
      },
      typeActions: { display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap', marginLeft: 'auto' },
      typeAction: { display: 'flex', alignItems: 'center', gap: 6 },
      actionLabel: { fontSize: 13, lineHeight: '20px', color: tokens.secondary, minWidth: 30 },
      matrixCell: { flex: '0 0 56px', display: 'flex', justifyContent: 'center' },
      input: {
        boxSizing: 'border-box',
        height: 32,
        padding: '0 8px',
        borderRadius: tokens.radiusMd,
        border: '0.5px solid ' + tokens.border,
        background: 'transparent',
        color: tokens.text,
        font: 'inherit',
        fontSize: 13,
        width: 92,
        minWidth: 0,
      },
      status: (kind) => ({
        fontSize: 12,
        lineHeight: '18px',
        color: kind === 'ok' ? tokens.success : kind === 'error' ? tokens.error : tokens.tertiary,
      }),
      resetButton: { alignSelf: 'flex-start', marginTop: 2, height: 30, padding: '0 12px' },
      warning: { fontSize: 12, lineHeight: '18px', color: tokens.error },
      logHeader: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' },
      logActions: { display: 'flex', alignItems: 'center', gap: 8 },
      smallButton: { height: 28, padding: '0 10px', fontSize: 12 },
      logBox: {
        maxHeight: 260,
        overflow: 'auto',
        borderRadius: tokens.radiusMd,
        border: '0.5px solid ' + tokens.border,
        padding: '8px 10px',
        background: 'transparent',
        display: 'flex',
        flexDirection: 'column',
        gap: 2,
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
        fontSize: 11,
        lineHeight: '16px',
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-all',
      },
      logLine: (kind) => ({
        color:
          kind === 'error'
            ? tokens.error
            : kind === 'ok'
              ? tokens.success
              : kind === 'info'
                ? tokens.text
                : tokens.caption,
      }),
    }

    function switchStyle(on, disabled) {
      return {
        position: 'relative',
        width: 40,
        height: 22,
        padding: 0,
        border: 'none',
        borderRadius: 11,
        cursor: disabled ? 'default' : 'pointer',
        opacity: disabled ? 0.5 : 1,
        background: on ? tokens.accent : tokens.borderStrong,
        transition: 'background .12s ease',
        flexShrink: 0,
      }
    }

    function knobStyle(on) {
      return {
        position: 'absolute',
        top: 3,
        left: on ? 21 : 3,
        width: 16,
        height: 16,
        borderRadius: '50%',
        background: '#ffffff',
        transition: 'left .12s ease',
        boxShadow: '0 1px 2px rgba(0,0,0,.35)',
      }
    }

    function Toggle({ checked, disabled, onChange }) {
      return h(
        'button',
        {
          type: 'button',
          role: 'switch',
          'aria-checked': checked ? 'true' : 'false',
          disabled,
          style: switchStyle(checked, disabled),
          onClick: () => {
            if (!disabled) onChange(!checked)
          },
        },
        h('span', { style: knobStyle(checked) }),
      )
    }

    /** 订阅 ctx.configForms 的表单快照。 */
    function useSnapshot(scope) {
      const [state, setState] = React.useState(() => {
        try {
          return scope?.getSnapshot?.()
        } catch {
          return undefined
        }
      })

      React.useEffect(() => {
        if (!scope || typeof scope.subscribe !== 'function') return undefined
        let alive = true
        const update = () => {
          if (!alive) return
          try {
            setState(scope.getSnapshot())
          } catch {
            /* 表单已销毁 */
          }
        }
        update()
        let dispose
        try {
          dispose = scope.subscribe(update)
        } catch {
          /* 忽略：退化为只读首帧 */
        }
        return () => {
          alive = false
          try {
            dispose?.()
          } catch {}
        }
      }, [scope])

      return state
    }

    function useScopeValues(scope) {
      const state = useSnapshot(scope)
      const snapshot = state ?? {}
      const source = snapshot.value ?? snapshot.base ?? {}
      return {
        snapshot,
        source,
        valueOf: (key) => {
          const raw = source?.[key]
          return raw === undefined || raw === null ? DEFAULTS[key] : raw
        },
        typeValueOf: (type, action) => {
          const raw = source?.types?.[type]?.[action]
          return raw === undefined || raw === null ? DEFAULTS.types[type][action] : raw === true
        },
        typeDayOf: (type, key) => {
          const raw = source?.types?.[type]?.[key]
          return raw === undefined || raw === null ? DEFAULTS.types[type][key] : raw
        },
      }
    }

    function Field({ t, label, hint, children }) {
      return h(
        'div',
        { style: styles.row },
        h(
          'div',
          { style: styles.rowText },
          h('span', { style: styles.label }, label),
          hint ? h('span', { style: styles.hint }, hint) : null,
        ),
        h('div', { style: styles.control }, children),
      )
    }

    function NumberInput({ value, limits, disabled, suffix, onCommit }) {
      const [draft, setDraft] = React.useState(String(value))

      React.useEffect(() => {
        setDraft(String(value))
      }, [value])

      const commit = () => {
        const parsed = Number.parseInt(draft, 10)
        if (!Number.isFinite(parsed)) {
          setDraft(String(value))
          return
        }
        const clamped = Math.min(limits.max, Math.max(limits.min, parsed))
        setDraft(String(clamped))
        if (clamped !== value) onCommit(clamped)
      }

      return h(
        'span',
        { style: { display: 'inline-flex', alignItems: 'center', gap: 6 } },
        h('input', {
          type: 'number',
          inputMode: 'numeric',
          min: limits.min,
          max: limits.max,
          step: 1,
          value: draft,
          disabled,
          style: styles.input,
          onChange: (event) => setDraft(event.target.value),
          onBlur: commit,
          onKeyDown: (event) => {
            if (event.key === 'Enter') commit()
          },
        }),
        suffix ? h('span', { style: styles.hint }, suffix) : null,
      )
    }

    /** 每种会话类型：归档/删除开关 + 各自的天数。 */
    function TypeMatrix({ t, disabled, typeValueOf, typeDayOf, onToggle, onDays }) {
      return h(
        'div',
        { style: styles.matrix, 'data-dsh-session-cleaner': 'types' },
        h('p', { style: styles.hint }, t('typesHint')),
        ...TYPES.map((type) =>
          h(
            'div',
            { key: type, style: styles.typeRow, 'data-dsh-session-cleaner': 'type-' + type },
            h(
              'div',
              { style: styles.rowText },
              h('span', { style: styles.label }, t('type_' + type)),
              h('span', { style: styles.hint }, t('type_' + type + 'Hint')),
              typeValueOf(type, 'delete') && !typeValueOf(type, 'archive')
                ? h(
                    'span',
                    { style: styles.warning, 'data-dsh-session-cleaner': 'type-' + type + '-noop' },
                    t('typeDeleteOnly'),
                  )
                : null,
            ),
            h(
              'div',
              { style: styles.typeActions },
              h(
                'div',
                { style: styles.typeAction, 'data-dsh-session-cleaner': 'type-' + type + '-archive' },
                h(Toggle, {
                  checked: typeValueOf(type, 'archive'),
                  disabled,
                  onChange: (next) => onToggle(type, 'archive', next),
                }),
                h('span', { style: styles.actionLabel }, t('colArchive')),
                h(NumberInput, {
                  value: typeDayOf(type, 'archiveAfterDays'),
                  limits: LIMITS.days,
                  disabled,
                  suffix: t('days'),
                  onCommit: (next) => onDays(type, 'archiveAfterDays', next),
                }),
              ),
              h(
                'div',
                { style: styles.typeAction, 'data-dsh-session-cleaner': 'type-' + type + '-delete' },
                h(Toggle, {
                  checked: typeValueOf(type, 'delete'),
                  disabled,
                  onChange: (next) => onToggle(type, 'delete', next),
                }),
                h('span', { style: styles.actionLabel }, t('colDelete')),
                h(NumberInput, {
                  value: typeDayOf(type, 'deleteAfterDays'),
                  limits: LIMITS.days,
                  disabled,
                  suffix: t('days'),
                  onCommit: (next) => onDays(type, 'deleteAfterDays', next),
                }),
              ),
            ),
          ),
        ),
        h('p', { style: styles.hint }, t('neverTouched')),
      )
    }

    function SettingsBody({ scope, t, compact }) {
      const { snapshot, valueOf, typeValueOf, typeDayOf } = useScopeValues(scope)
      const [writeState, setWriteState] = React.useState(undefined)

      const writable = snapshot.writable === true
      const ready = snapshot.status === 'ready' || snapshot.status === undefined
      const disabled = !writable || !ready

      const write = (ops) => {
        if (!scope || typeof scope.mutate !== 'function') {
          setWriteState({ kind: 'error', text: t('unavailable') })
          return
        }
        setWriteState({ kind: 'pending', text: t('saving') })
        Promise.resolve()
          .then(() => scope.mutate(ops))
          .then((ok) => setWriteState({ kind: ok ? 'ok' : 'error', text: ok ? t('saved') : t('saveFailed') }))
          .catch(() => setWriteState({ kind: 'error', text: t('saveFailed') }))
      }

      const setField = (key, value) => write([{ op: 'set', path: [key], value }])

      const setTypeField = (type, action, value) =>
        write([{ op: 'set', path: ['types', type, action], value }])

      const setTypeDays = (type, key, value) =>
        write([{ op: 'set', path: ['types', type, key], value }])

      const reset = () => {
        if (!scope || typeof scope.mutate !== 'function') return
        const ops = Object.keys(DEFAULTS)
          .filter((key) => key !== 'types')
          .map((key) => ({ op: 'unset', path: [key] }))
        for (const type of TYPES) {
          for (const key of TYPE_KEYS) {
            ops.push({ op: 'unset', path: ['types', type, key] })
          }
        }
        write(ops)
      }

      if (snapshot.status === 'loading') {
        return h('p', { style: styles.intro }, t('loading'))
      }

      if (scope === undefined || scope === null || snapshot.status === 'unavailable') {
        return h('p', { style: styles.intro }, t('unavailable'))
      }

      const anyAction = TYPES.some((type) => typeValueOf(type, 'archive') || typeValueOf(type, 'delete'))
      const invalidRange = TYPES.some(
        (type) =>
          typeValueOf(type, 'archive') &&
          typeValueOf(type, 'delete') &&
          typeDayOf(type, 'deleteAfterDays') < typeDayOf(type, 'archiveAfterDays'),
      )

      return h(
        'div',
        { style: { display: 'flex', flexDirection: 'column', gap: 12 } },
        compact ? null : h('p', { style: styles.intro }, t('intro')),
        h(
          'div',
          { style: styles.notice },
          h('div', { style: styles.noticeTitle }, t('rulesTitle')),
          h(
            'ul',
            { style: styles.noticeList },
            RULES.map((key) => h('li', { key, style: styles.noticeItem }, t(key))),
          ),
        ),
        h(
          'div',
          { style: styles.card },
          h(Field, {
            t,
            label: t('enabled'),
            hint: t('enabledHint'),
            children: h(Toggle, {
              checked: valueOf('enabled') !== false,
              disabled,
              onChange: (next) => setField('enabled', next),
            }),
          }),
          h('h3', { style: styles.sectionTitle }, t('typesTitle')),
          h(TypeMatrix, {
            t,
            disabled,
            typeValueOf,
            typeDayOf,
            onToggle: setTypeField,
            onDays: setTypeDays,
          }),
        ),
        h(
          'div',
          { style: styles.card },
          h(Field, {
            t,
            label: t('checkIntervalMinutes'),
            hint: t('checkIntervalMinutesHint'),
            children: h(NumberInput, {
              value: valueOf('checkIntervalMinutes'),
              limits: LIMITS.checkIntervalMinutes,
              disabled,
              suffix: t('minutes'),
              onCommit: (next) => setField('checkIntervalMinutes', next),
            }),
          }),
        ),
        invalidRange ? h('p', { style: styles.warning }, t('invalidRange')) : null,
        anyAction ? null : h('p', { style: styles.warning }, t('noAction')),
        TYPES.some((type) => typeValueOf(type, 'delete') && !typeValueOf(type, 'archive'))
          ? h('p', { style: styles.hint }, t('deleteOnlyArchived'))
          : null,
        writable ? null : h('p', { style: styles.hint }, t('unavailable')),
        writeState ? h('p', { style: styles.status(writeState.kind) }, writeState.text) : null,
        h('button', { type: 'button', style: styles.resetButton, onClick: reset, disabled }, t('reset')),
        h(LogPanel, { t }),
      )
    }

    function summarize({ t, valueOf, typeValueOf, typeDayOf }) {
      const on = valueOf('enabled') !== false
      const marks = TYPES.map((type) => {
        const parts = []
        if (typeValueOf(type, 'archive')) {
          parts.push(t('markArchive', { days: String(typeDayOf(type, 'archiveAfterDays')) }))
        }
        if (typeValueOf(type, 'delete')) {
          parts.push(t('markDelete', { days: String(typeDayOf(type, 'deleteAfterDays')) }))
        }
        return t('type_' + type) + ':' + (parts.length ? parts.join('/') : t('dash'))
      }).join(' · ')
      return (
        t('summary', { interval: String(valueOf('checkIntervalMinutes')) }) +
        (on ? t('summaryOn') : t('summaryOff')) +
        t('summaryTypes', { types: marks })
      )
    }

    function formatClock(value) {
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return ''
      try {
        return new Date(value).toLocaleString()
      } catch {
        try {
          return new Date(value).toISOString()
        } catch {
          return ''
        }
      }
    }

    function logLineKind(line) {
      if (typeof line !== 'string') return 'muted'
      if (line.includes('[delete]')) return 'error'
      if (line.includes('[archive]')) return 'ok'
      if (line.includes('[sweep] done')) return 'ok'
      if (line.includes('[sweep]')) return 'info'
      if (line.includes('[start]') || line.includes('[stop]')) return 'info'
      return 'muted'
    }

    /** 清理日志面板：读取宿主日志 + 手动触发一次扫描 + 自动刷新。 */
    function LogPanel({ t }) {
      const [log, setLog] = React.useState({ state: 'loading', data: null, error: null })
      const [running, setRunning] = React.useState(false)
      const aliveRef = React.useRef(true)

      function refresh() {
        return fetch(LOG_ENDPOINT + '?limit=200', {
          headers: { accept: 'application/json' },
          cache: 'no-store',
        })
          .then((response) => {
            if (!response.ok) throw new Error('HTTP ' + response.status)
            return response.json()
          })
          .then((data) => {
            if (aliveRef.current) setLog({ state: 'ready', data, error: null })
            return data
          })
          .catch((error) => {
            if (aliveRef.current) {
              setLog((prev) => ({
                state: prev && prev.data ? 'ready' : 'failed',
                data: prev ? prev.data : null,
                error: String((error && error.message) || error),
              }))
            }
            return null
          })
      }

      React.useEffect(() => {
        aliveRef.current = true
        refresh()
        const timer = setInterval(refresh, LOG_REFRESH_MS)
        return () => {
          aliveRef.current = false
          clearInterval(timer)
        }
      }, [])

      function runNow() {
        if (running) return
        let proceed = true
        try {
          if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
            proceed = window.confirm(t('logConfirmRun'))
          }
        } catch {
          proceed = true
        }
        if (!proceed) return
        setRunning(true)
        fetch(RUN_ENDPOINT, { method: 'POST', headers: { accept: 'application/json' } })
          .then((response) => response.json().catch(() => ({ ok: response.ok })))
          .then(() => refresh())
          .catch((error) => {
            if (aliveRef.current) {
              setLog((prev) => ({
                ...(prev || { state: 'failed', data: null }),
                error: String((error && error.message) || error),
              }))
            }
          })
          .then(() => {
            if (aliveRef.current) setRunning(false)
          })
      }

      const data = log && log.data
      const runtime = data && data.runtime
      const lines = data && Array.isArray(data.lines) ? data.lines : []
      const ordered = lines.slice().reverse()

      return h(
        'div',
        { style: styles.card, 'data-dsh-session-cleaner': 'logs' },
        h(
          'div',
          { style: styles.logHeader },
          h('h3', { style: styles.sectionTitle }, t('logTitle')),
          h(
            'div',
            { style: styles.logActions },
            h(
              'button',
              { type: 'button', style: styles.smallButton, onClick: () => refresh(), disabled: running },
              t('logRefresh'),
            ),
            h(
              'button',
              { type: 'button', style: styles.smallButton, onClick: runNow, disabled: running },
              running ? t('logRunning') : t('logRunNow'),
            ),
          ),
        ),
        h('p', { style: styles.hint }, t('logHint')),
        runtime
          ? h(
              'p',
              { style: styles.hint, 'data-dsh-session-cleaner': 'log-status' },
              t('logStatus', {
                armed: runtime.armed ? t('logArmed') : t('logStopped'),
                last: runtime.lastSweepAt ? formatClock(runtime.lastSweepAt) : t('logNever'),
                next: runtime.nextSweepAt ? formatClock(runtime.nextSweepAt) : t('logNever'),
              }),
            )
          : null,
        data && data.file
          ? h('p', { style: styles.hint, 'data-dsh-session-cleaner': 'log-file' }, t('logFile', { file: data.file }))
          : null,
        log && log.error ? h('p', { style: styles.warning }, t('logFailed') + ': ' + log.error) : null,
        log && log.state === 'loading'
          ? h('p', { style: styles.hint }, t('logLoading'))
          : ordered.length === 0
            ? h('p', { style: styles.hint }, t('logEmpty'))
            : h(
                'div',
                { style: styles.logBox, 'data-dsh-session-cleaner': 'log-lines' },
                ordered.map((line, index) =>
                  h('div', { key: String(ordered.length - index), style: styles.logLine(logLineKind(line)) }, line),
                ),
              ),
      )
    }

    /** 设置面板里的独立页（用户最常去的地方）。 */
    function SettingsSection({ scope, t }) {
      return h(
        'div',
        { style: styles.page, 'data-dsh-session-cleaner': 'section' },
        h('h2', { style: styles.title }, t('title')),
        h(SettingsBody, { scope, t }),
      )
    }

    /** summary 视图只给一行文字；hook 必须在同一组件里无条件调用。 */
    function SummaryLine({ scope, t }) {
      const { valueOf, typeValueOf, typeDayOf } = useScopeValues(scope)
      return h('span', null, summarize({ t, valueOf, typeValueOf, typeDayOf }))
    }

    /** 插件页：包级配置块（view='summary' 给一行说明，view='page' 给表单）。 */
    function BundleConfig({ scope, t, view }) {
      if (view === 'summary') return h(SummaryLine, { scope, t })
      return h(SettingsBody, { scope, t, compact: true })
    }

    /** 插件行详情页（同步：summary 当该行说明，page 当表单）。 */
    function RowConfig({ scope, t, view }) {
      if (view === 'summary') return h(SummaryLine, { scope, t })
      return h(
        'div',
        { style: styles.page, 'data-dsh-session-cleaner': 'row' },
        h(SettingsBody, { scope, t, compact: true }),
      )
    }

    return {
      inject: ['slots', 'locale', 'configForms'],

      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, DICTIONARIES), 'dsh-session-cleaner: dictionaries')

        const t = ctx.locale.bind(NS)

        let scope
        try {
          scope = ctx.configForms.get(ENTRY_ID)
        } catch (error) {
          scope = undefined
          console.warn('[dsh-session-cleaner] config form unavailable', error)
        }

        if (scope === undefined) {
          console.warn(
            '[dsh-session-cleaner] settings form not exposed: check that index.js declares .volatile() fields and the entry id matches the package name',
          )
        }

        const injected = () => ({ scope, t })

        ctx.slots.inject('settings.section', () =>
          ctx.slots.register(
            {
              name: 'settings.section',
              id: ENTRY_ID,
              order: 62,
              label: () => t('nav'),
              locale: NS,
              inject: injected,
            },
            SettingsSection,
          ),
        )

        ctx.slots.inject('plugins.bundle.config', () =>
          ctx.slots.register(
            { name: 'plugins.bundle.config', key: ENTRY_ID, locale: NS, inject: injected },
            BundleConfig,
          ),
        )

        ctx.slots.inject('plugins.row.config', () =>
          ctx.slots.register(
            {
              name: 'plugins.row.config',
              key: ENTRY_ID + '#' + ROW_ID,
              locale: NS,
              inject: injected,
            },
            RowConfig,
          ),
        )
      },
    }
  },
})
