/* global window */

/**
 * 定时任务会话自动清理 — 浏览器半侧（配置界面）。
 *
 * 宿主半侧 index.js 用 schemastery 声明了 5 个 .volatile() 字段，因此
 * dsh-settings 的 describe() 会为条目 `dsh-automation-session-cleaner`
 * 暴露一个可写表单；这里通过 ctx.configForms.get(ENTRY_ID) 拿同一份表单。
 *
 * 注册三个座位：
 *   1) settings.section                        —— 设置面板里的独立页（用户最容易找到的地方）
 *   2) plugins.bundle.config (key=包名)        —— 插件页「本包配置」
 *   3) plugins.row.config (key=包名#行id)      —— 插件行详情页
 */
window.__ModuleLoader__.load({
  id: 'dsh-automation-session-cleaner',

  factory(require) {
    const React = require('react')

    const h = React.createElement

    const NS = 'dsh-automation-session-cleaner'

    // 等于 package.json 的 name，也是 cordis.patch.yml 里的行 id / 设置命名空间。
    const ENTRY_ID = 'dsh-automation-session-cleaner'

    // cordis.patch.yml 里 insert 的行 id（plugins.row.config 的 key = `<包名>#<行 id>`）。
    const ROW_ID = 'dsh-automation-session-cleaner'

    const DEFAULTS = {
      enabled: true,
      archiveAfterDays: 3,
      deleteAfterDays: 15,
      checkIntervalMinutes: 60,
      dryRun: false,
    }

    const LIMITS = {
      archiveAfterDays: { min: 1, max: 3650 },
      deleteAfterDays: { min: 1, max: 3650 },
      checkIntervalMinutes: { min: 1, max: 1440 },
    }

    const DICTIONARIES = {
      zh: {
        nav: '定时任务会话清理',
        title: '定时任务会话自动清理',
        intro:
          '只处理定时任务生成的会话（ID 以 dsh-automation-session- 开头）；普通聊天与 IM 会话永不触碰。',
        loading: '正在读取配置…',
        unavailable: '当前无法读取或修改该插件的配置。',
        saving: '保存中…',
        saved: '已保存',
        saveFailed: '保存失败',
        reset: '恢复默认值',
        enabled: '启用自动清理',
        enabledHint: '关闭后不再归档或删除任何会话（定时器仍在，只是不再动手）。',
        archiveAfterDays: '归档天数',
        archiveAfterDaysHint: '运行结束后多少天把会话标记为归档（会话仍保留，可在归档区找到）。',
        deleteAfterDays: '删除天数',
        deleteAfterDaysHint: '运行结束后多少天删除已归档会话的日志与投影缓存（附件不删）。',
        checkIntervalMinutes: '扫描间隔（分钟）',
        checkIntervalMinutesHint: '清理服务多久检查一次，默认 60 分钟。',
        dryRun: '演练模式',
        dryRunHint: '只写日志、不实际归档或删除，用来先确认目标范围。',
        invalidRange: '删除天数不能小于归档天数，否则清理会被跳过。',
        summary: '归档 {archive} 天 · 删除 {delete} 天 · 每 {interval} 分钟扫描 · ',
        summaryOn: '已启用',
        summaryOff: '已停用',
        days: '天',
        minutes: '分钟',
      },
      en: {
        nav: 'Scheduled session cleanup',
        title: 'Scheduled-task session cleanup',
        intro:
          'Only sessions created by scheduled tasks (ids starting with dsh-automation-session-) are touched; ordinary chats and IM sessions never are.',
        loading: 'Loading configuration…',
        unavailable: 'This plugin’s configuration cannot be read or written right now.',
        saving: 'Saving…',
        saved: 'Saved',
        saveFailed: 'Save failed',
        reset: 'Restore defaults',
        enabled: 'Enable automatic cleanup',
        enabledHint: 'When off, nothing is archived or deleted (the timer keeps running).',
        archiveAfterDays: 'Archive after (days)',
        archiveAfterDaysHint: 'Days after a run finishes before the session is marked archived.',
        deleteAfterDays: 'Delete after (days)',
        deleteAfterDaysHint: 'Days after a run finishes before archived session logs are removed.',
        checkIntervalMinutes: 'Scan interval (minutes)',
        checkIntervalMinutesHint: 'How often the sweeper runs; default 60 minutes.',
        dryRun: 'Dry run',
        dryRunHint: 'Only write the log, never archive or delete — use it to verify the target set.',
        invalidRange: 'Delete days must be greater than or equal to archive days, otherwise the sweep is skipped.',
        summary: 'Archive {archive}d · delete {delete}d · scan every {interval}m · ',
        summaryOn: 'enabled',
        summaryOff: 'disabled',
        days: 'd',
        minutes: 'm',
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
      card: {
        border: '0.5px solid ' + tokens.cardStroke,
        background: tokens.cardFill,
        borderRadius: tokens.radiusLg,
        padding: '12px 14px',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
      },
      row: { display: 'flex', alignItems: 'center', gap: 12, minWidth: 0, flexWrap: 'wrap' },
      rowText: { display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0, flex: '1 1 160px' },
      label: { fontSize: 14, lineHeight: '22px', fontWeight: 400 },
      hint: { fontSize: 12, lineHeight: '18px', color: tokens.caption },
      control: { display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0, marginLeft: 'auto' },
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
        valueOf: (key) => {
          const raw = source?.[key]
          return raw === undefined || raw === null ? DEFAULTS[key] : raw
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

    function SettingsBody({ scope, t, compact }) {
      const { snapshot, valueOf } = useScopeValues(scope)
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

      const reset = () => {
        if (!scope || typeof scope.mutate !== 'function') return
        write(Object.keys(DEFAULTS).map((key) => ({ op: 'unset', path: [key] })))
      }

      if (snapshot.status === 'loading') {
        return h('p', { style: styles.intro }, t('loading'))
      }

      if (scope === undefined || scope === null || snapshot.status === 'unavailable') {
        return h('p', { style: styles.intro }, t('unavailable'))
      }

      const archiveDays = valueOf('archiveAfterDays')
      const deleteDays = valueOf('deleteAfterDays')

      return h(
        'div',
        { style: { display: 'flex', flexDirection: 'column', gap: 12 } },
        compact ? null : h('p', { style: styles.intro }, t('intro')),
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
          h(Field, {
            t,
            label: t('archiveAfterDays'),
            hint: t('archiveAfterDaysHint'),
            children: h(NumberInput, {
              value: archiveDays,
              limits: LIMITS.archiveAfterDays,
              disabled,
              suffix: t('days'),
              onCommit: (next) => setField('archiveAfterDays', next),
            }),
          }),
          h(Field, {
            t,
            label: t('deleteAfterDays'),
            hint: t('deleteAfterDaysHint'),
            children: h(NumberInput, {
              value: deleteDays,
              limits: LIMITS.deleteAfterDays,
              disabled,
              suffix: t('days'),
              onCommit: (next) => setField('deleteAfterDays', next),
            }),
          }),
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
          h(Field, {
            t,
            label: t('dryRun'),
            hint: t('dryRunHint'),
            children: h(Toggle, {
              checked: valueOf('dryRun') === true,
              disabled,
              onChange: (next) => setField('dryRun', next),
            }),
          }),
        ),
        deleteDays < archiveDays ? h('p', { style: styles.warning }, t('invalidRange')) : null,
        writable ? null : h('p', { style: styles.hint }, t('unavailable')),
        writeState ? h('p', { style: styles.status(writeState.kind) }, writeState.text) : null,
        h(
          'button',
          { type: 'button', style: styles.resetButton, onClick: reset, disabled },
          t('reset'),
        ),
      )
    }

    function summarize({ t, valueOf }) {
      const on = valueOf('enabled') !== false
      return (
        t('summary', {
          archive: String(valueOf('archiveAfterDays')),
          delete: String(valueOf('deleteAfterDays')),
          interval: String(valueOf('checkIntervalMinutes')),
        }) + (on ? t('summaryOn') : t('summaryOff'))
      )
    }

    /** 设置面板里的独立页（用户最常去的地方）。 */
    function SettingsSection({ scope, t }) {
      return h(
        'div',
        { style: styles.page, 'data-dsh-automation-session-cleaner': 'section' },
        h('h2', { style: styles.title }, t('title')),
        h(SettingsBody, { scope, t }),
      )
    }

    /** summary 视图只给一行文字；hook 必须在同一组件里无条件调用。 */
    function SummaryLine({ scope, t }) {
      const { valueOf } = useScopeValues(scope)
      return h('span', null, summarize({ t, valueOf }))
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
        { style: styles.page, 'data-dsh-automation-session-cleaner': 'row' },
        h(SettingsBody, { scope, t, compact: true }),
      )
    }

    return {
      inject: ['slots', 'locale', 'configForms'],

      apply(ctx) {
        ctx.effect(
          () => ctx.locale.register(NS, DICTIONARIES),
          'dsh-automation-session-cleaner: dictionaries',
        )

        const t = ctx.locale.bind(NS)

        let scope
        try {
          scope = ctx.configForms.get(ENTRY_ID)
        } catch (error) {
          scope = undefined
          console.warn('[dsh-automation-session-cleaner] config form unavailable', error)
        }

        if (scope === undefined) {
          console.warn(
            '[dsh-automation-session-cleaner] settings form not exposed: check that index.js declares .volatile() fields and the entry id matches the package name',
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
