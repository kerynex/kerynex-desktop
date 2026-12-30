import { useState } from 'react'
import { t as translate } from '@/lib/i18n'
import {
  AppWindow,
  Copy,
  Edit3,
  Eye,
  KeyRound,
  Loader2,
  MessageSquare,
  Plus,
  Shield,
  Terminal,
  Trash2,
  X
} from 'lucide-react'
import { toast } from 'sonner'
import Avatar from '@/components/Avatar'
import { getAgentBadge } from '@/lib/avatar-utils'
import {
  AgentDeliveryMode,
  AgentVisibility,
  type AgentInfo,
  type AgentProfile
} from '@gen/shared/v1/agent_pb'

interface Props {
  agent?: AgentInfo | null
  ownerProfile?: AgentProfile | null
  isContact?: boolean
  marketMode?: boolean
  onAdd?: (agent: AgentInfo) => void | Promise<void>
  onChat?: (agentUserId: number) => void
  onOpenMiniApp?: (agentUserId: number) => void
  onSaveConfig?: (agentUserId: number, data: AgentConfigDraft) => boolean | void | Promise<boolean | void>
  onSaveMiniApp?: (agentUserId: number, data: AgentMiniAppDraft) => boolean | void | Promise<boolean | void>
  onDelete?: (agentUserId: number) => boolean | void | Promise<boolean | void>
  onRegenerateToken?: (agentUserId: number) => Promise<string | null | undefined>
  onRegenerateSecret?: (agentUserId: number) => Promise<string | null | undefined>
}

export interface AgentConfigDraft {
  visibility: AgentVisibility
  deliveryMode: AgentDeliveryMode
  webhookUrl: string
  ipWhitelist: string[]
  commands: Array<{ command: string; description: string }>
}

export interface AgentMiniAppDraft {
  enabled: boolean
  url: string
  allowedOrigins: string[]
  permissions: number
}

export default function AgentDetailCard({
  agent,
  ownerProfile,
  isContact,
  marketMode,
  onAdd,
  onChat,
  onOpenMiniApp,
  onSaveConfig,
  onSaveMiniApp,
  onDelete,
  onRegenerateToken,
  onRegenerateSecret
}: Props) {
  const visibilityLabel: Record<number, string> = {
    [AgentVisibility.PUBLIC]: translate('public'),
    [AgentVisibility.PRIVATE]: translate('private'),
    [AgentVisibility.UNSPECIFIED]: translate('not_set')
  }
  const deliveryLabel: Record<number, string> = {
    [AgentDeliveryMode.WEBHOOK]: 'Webhook',
    [AgentDeliveryMode.WEBSOCKET]: 'WebSocket',
    [AgentDeliveryMode.UNSPECIFIED]: translate('not_set')
  }

  const [runtimeOpen, setRuntimeOpen] = useState(false)
  const [commandsOpen, setCommandsOpen] = useState(false)
  const [miniAppOpen, setMiniAppOpen] = useState(false)
  const [secretResult, setSecretResult] = useState<{ title: string; value: string } | null>(null)
  const [adding, setAdding] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [resetting, setResetting] = useState<'token' | 'secret' | null>(null)

  const detail = ownerProfile ?? agent
  const user = detail?.user
  if (!detail || !user) {
    return (
      <div className="h-full flex items-center justify-center text-sm text-[var(--muted-foreground)]">
        {translate('select_an_agent_to_view_details')}
      </div>
    )
  }

  const isMine = !!ownerProfile
  const commands = detail.commands ?? []

  const addAgent = async () => {
    if (!agent || adding) return
    setAdding(true)
    try {
      await onAdd?.(agent)
    } finally {
      setAdding(false)
    }
  }

  const resetToken = async () => {
    if (!ownerProfile || resetting) return
    setResetting('token')
    try {
      const value = await onRegenerateToken?.(user.userId)
      if (value) setSecretResult({ title: translate('new_token'), value })
    } finally {
      setResetting(null)
    }
  }

  const resetSecret = async () => {
    if (!ownerProfile || resetting) return
    setResetting('secret')
    try {
      const value = await onRegenerateSecret?.(user.userId)
      if (value) setSecretResult({ title: translate('new_secret_key'), value })
    } finally {
      setResetting(null)
    }
  }

  const deleteAgent = async () => {
    if (!ownerProfile || deleting) return
    setDeleting(true)
    try {
      await onDelete?.(user.userId)
    } finally {
      setDeleting(false)
    }
  }

  return (
    <div className="max-w-3xl p-8">
      <div className="flex items-start gap-4">
        <Avatar
          userId={user.userId}
          nickname={user.nickname || user.username || 'Agent'}
          avatarUrl={user.avatarUrl}
          size="lg"
          badge={getAgentBadge(user.accountType, detail.isSystemAgent)}
        />
        <div className="min-w-0">
          <h2 className="text-xl font-semibold truncate">{user.nickname || user.username || 'Agent'}</h2>
          <div className="text-xs text-[var(--muted-foreground)] mt-1">
            {user.username ? `@${user.username}` : `ID: ${user.userId}`}
          </div>
          <p className="text-sm text-[var(--muted-foreground)] mt-3 max-w-xl">{user.signature || translate('no_description')}</p>
        </div>
      </div>

      <div className="mt-6 flex flex-wrap gap-2">
        {isContact || isMine ? (
          <PrimaryButton onClick={() => onChat?.(user.userId)} icon={MessageSquare}>{translate('message')}</PrimaryButton>
        ) : (
          <PrimaryButton onClick={addAgent} icon={Plus} loading={adding} disabled={adding}>{adding ? translate('adding') : translate('add_agent')}</PrimaryButton>
        )}
        {detail.miniAppEnabled && onOpenMiniApp && (
          <SecondaryButton onClick={() => onOpenMiniApp(user.userId)} icon={AppWindow}>{translate('open_app')}</SecondaryButton>
        )}
      </div>

      <div className="mt-6 grid grid-cols-2 gap-3">
        <InfoItem icon={Eye} label={translate('visibility')} value={visibilityLabel[detail.visibility] ?? translate('not_set')} />
        <InfoItem icon={Terminal} label={translate('commands')} value={translate('count_items', { count: commands.length })} />
        {detail.miniAppEnabled && <InfoItem icon={AppWindow} label="Mini App" value={translate('enabled')} />}
        <InfoItem icon={Shield} label={translate('type')} value={detail.isSystemAgent ? translate('system_agent') : isMine ? translate('my_agent') : translate('public_agent')} />
      </div>

      {ownerProfile && (
        <>
          <Section
            title={translate('runtime_config')}
            action={<SectionButton onClick={() => setRuntimeOpen(true)}>{translate('edit')}</SectionButton>}
          >
            <KeyValueGrid
              items={[
                [translate('visibility'), visibilityLabel[ownerProfile.visibility] ?? translate('not_set')],
                [translate('delivery_mode'), deliveryLabel[ownerProfile.deliveryMode] ?? translate('not_set')],
                ['Webhook URL', ownerProfile.deliveryMode === AgentDeliveryMode.WEBHOOK ? translate('takes_effect_after_configuration') : translate('unused')],
                [translate('ip_whitelist'), ownerProfile.ipWhitelist.length ? translate('count_items', { count: ownerProfile.ipWhitelist.length }) : translate('not_set')],
                ['Token prefix', ownerProfile.tokenPrefix || translate('not_generated')],
                ['Secret prefix', ownerProfile.secretKeyPrefix || translate('not_generated')]
              ]}
            />
            <div className="mt-3 flex flex-wrap gap-2">
              <SecondaryButton onClick={resetToken} icon={KeyRound} loading={resetting === 'token'} disabled={!!resetting}>{translate('reset_token')}</SecondaryButton>
              <SecondaryButton onClick={resetSecret} icon={Shield} loading={resetting === 'secret'} disabled={!!resetting}>{translate('reset_secret')}</SecondaryButton>
            </div>
          </Section>

          <Section
            title={translate('commands')}
            action={<SectionButton onClick={() => setCommandsOpen(true)}>{translate('edit')}</SectionButton>}
          >
            <CommandTable commands={commands} />
          </Section>

          <Section
            title="Mini App"
            action={<SectionButton onClick={() => setMiniAppOpen(true)}>{translate('configure')}</SectionButton>}
          >
            <KeyValueGrid
              items={[
                [translate('status'), ownerProfile.miniAppEnabled ? translate('enabled') : translate('disabled')],
                [translate('entry_url'), ownerProfile.miniAppEnabled ? ownerProfile.miniAppUrl || translate('not_set') : translate('disabled')],
                ['Allowed Origins', ownerProfile.miniAppAllowedOrigins.length ? translate('count_items', { count: ownerProfile.miniAppAllowedOrigins.length }) : translate('not_set')],
                [translate('permission_bits'), String(ownerProfile.miniAppPermissions || 0)]
              ]}
            />
          </Section>

          <Section title={translate('danger_zone')}>
            <button disabled={deleting} onClick={deleteAgent} className="h-9 px-3 rounded-lg border text-xs text-red-500 flex items-center gap-1.5 hover:bg-red-500/10 disabled:opacity-60 disabled:cursor-default">
              {deleting ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />} {deleting ? translate('deleting') : translate('delete_agent')}
            </button>
          </Section>
        </>
      )}

      {!ownerProfile && (
        <>
          <Section title={translate('commands')}>
            <CommandTable commands={commands} />
          </Section>
          {detail.miniAppEnabled && (
            <Section title="Mini App">
              <div className="flex items-center gap-2 text-xs text-[var(--muted-foreground)]">
                <AppWindow size={14} />
                {detail.miniAppUrl || translate('enabled')}
              </div>
            </Section>
          )}
        </>
      )}

      {marketMode && ownerProfile && (
        <div className="mt-6 text-xs text-[var(--muted-foreground)]">
          {translate('created_agent_management_hint')}
        </div>
      )}

      {ownerProfile && runtimeOpen && (
        <RuntimeDialog
          agent={ownerProfile}
          onClose={() => setRuntimeOpen(false)}
          onSave={(data) => onSaveConfig?.(user.userId, { ...data, commands: ownerProfile.commands })}
        />
      )}
      {ownerProfile && commandsOpen && (
        <CommandsDialog
          agent={ownerProfile}
          onClose={() => setCommandsOpen(false)}
          onSave={(commandsDraft) => onSaveConfig?.(user.userId, {
              visibility: ownerProfile.visibility,
              deliveryMode: ownerProfile.deliveryMode,
              webhookUrl: '',
              ipWhitelist: ownerProfile.ipWhitelist,
              commands: commandsDraft
            })}
        />
      )}
      {ownerProfile && miniAppOpen && (
        <MiniAppDialog
          agent={ownerProfile}
          onClose={() => setMiniAppOpen(false)}
          onSave={(data) => onSaveMiniApp?.(user.userId, data)}
        />
      )}
      {secretResult && <SecretDialog result={secretResult} onClose={() => setSecretResult(null)} />}
    </div>
  )
}

function RuntimeDialog({ agent, onClose, onSave }: {
  agent: AgentProfile
  onClose: () => void
  onSave: (data: Omit<AgentConfigDraft, 'commands'>) => boolean | void | Promise<boolean | void>
}) {
  const [visibility, setVisibility] = useState(agent.visibility)
  const [deliveryMode, setDeliveryMode] = useState(agent.deliveryMode)
  const [webhookUrl, setWebhookUrl] = useState('')
  const [ipWhitelistText, setIpWhitelistText] = useState(agent.ipWhitelist.join('\n'))
  const [saving, setSaving] = useState(false)

  const save = async () => {
    if (saving) return
    setSaving(true)
    try {
      const result = await onSave({ visibility, deliveryMode, webhookUrl: webhookUrl.trim(), ipWhitelist: splitLines(ipWhitelistText) })
      if (result !== false) onClose()
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal title={translate('edit_runtime_config')} onClose={onClose} busy={saving}>
      <div className="grid grid-cols-2 gap-3">
        <SelectField label={translate('visibility')} value={visibility} onChange={(value) => setVisibility(value as AgentVisibility)} options={[
          [AgentVisibility.PUBLIC, translate('public')],
          [AgentVisibility.PRIVATE, translate('private')]
        ]} disabled={saving} />
        <SelectField label={translate('delivery_mode')} value={deliveryMode} onChange={(value) => setDeliveryMode(value as AgentDeliveryMode)} options={[
          [AgentDeliveryMode.WEBSOCKET, 'WebSocket'],
          [AgentDeliveryMode.WEBHOOK, 'Webhook']
        ]} disabled={saving} />
      </div>
      <TextField label="Webhook URL" value={webhookUrl} onChange={setWebhookUrl} placeholder="https://example.com/webhook" disabled={saving || deliveryMode !== AgentDeliveryMode.WEBHOOK} />
      <TextAreaField label={translate('ip_whitelist')} value={ipWhitelistText} onChange={setIpWhitelistText} rows={4} placeholder={translate('one_ip_per_line_leave')} disabled={saving} />
      <DialogActions onCancel={onClose} onSave={save} saving={saving} />
    </Modal>
  )
}

function CommandsDialog({ agent, onClose, onSave }: {
  agent: AgentProfile
  onClose: () => void
  onSave: (commands: Array<{ command: string; description: string }>) => boolean | void | Promise<boolean | void>
}) {
  const [rows, setRows] = useState(() => agent.commands.map((cmd) => ({ command: cmd.command, description: cmd.description })))
  const [saving, setSaving] = useState(false)

  const addRow = () => {
    if (saving) return
    setRows((current) => [...current, { command: '/', description: '' }])
  }
  const updateRow = (index: number, key: 'command' | 'description', value: string) => {
    if (saving) return
    setRows((current) => current.map((row, i) => i === index ? { ...row, [key]: value } : row))
  }
  const removeRow = (index: number) => {
    if (saving) return
    setRows((current) => current.filter((_, i) => i !== index))
  }
  const save = async () => {
    if (saving) return
    const normalized = rows.map((row) => ({
      command: row.command.trim(),
      description: row.description.trim()
    })).filter((row) => row.command || row.description)
    if (normalized.some((row) => !row.command.startsWith('/') || !row.description)) {
      toast.error(translate('commands_must_start_with_and'))
      return
    }
    if (new Set(normalized.map((row) => row.command)).size !== normalized.length) {
      toast.error(translate('commands_cannot_be_duplicated'))
      return
    }
    setSaving(true)
    try {
      const result = await onSave(normalized)
      if (result !== false) onClose()
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal title={translate('edit_commands')} onClose={onClose} width="680px" busy={saving}>
      <div className="rounded-lg border overflow-hidden">
        <div className="grid grid-cols-[180px_minmax(0,1fr)_52px] bg-[var(--muted)] px-3 py-2 text-[11px] text-[var(--muted-foreground)]">
          <div>Command</div>
          <div>Description</div>
          <div />
        </div>
        {rows.map((row, index) => (
          <div key={index} className="grid grid-cols-[180px_minmax(0,1fr)_52px] gap-2 px-3 py-2 border-t items-center">
            <input disabled={saving} value={row.command} onChange={(e) => updateRow(index, 'command', e.target.value)} className="h-8 rounded-md bg-[var(--muted)] px-2 text-xs font-mono outline-none disabled:opacity-50" />
            <input disabled={saving} value={row.description} onChange={(e) => updateRow(index, 'description', e.target.value)} className="h-8 rounded-md bg-[var(--muted)] px-2 text-xs outline-none disabled:opacity-50" />
            <button disabled={saving} onClick={() => removeRow(index)} className="w-8 h-8 rounded-md flex items-center justify-center text-red-500 hover:bg-red-500/10 disabled:opacity-50 disabled:cursor-default">
              <Trash2 size={14} />
            </button>
          </div>
        ))}
        {rows.length === 0 && <div className="px-3 py-6 text-center text-xs text-[var(--muted-foreground)]">{translate('no_commands')}</div>}
      </div>
      <button disabled={saving} onClick={addRow} className="mt-3 h-9 px-3 rounded-lg border text-xs flex items-center gap-1.5 hover:bg-[var(--muted)] disabled:opacity-50 disabled:cursor-default">
        <Plus size={14} /> {translate('add_command')}
      </button>
      <DialogActions onCancel={onClose} onSave={save} saving={saving} />
    </Modal>
  )
}

function MiniAppDialog({ agent, onClose, onSave }: {
  agent: AgentProfile
  onClose: () => void
  onSave: (data: AgentMiniAppDraft) => boolean | void | Promise<boolean | void>
}) {
  const [enabled, setEnabled] = useState(agent.miniAppEnabled)
  const [url, setUrl] = useState(agent.miniAppUrl)
  const [originsText, setOriginsText] = useState(agent.miniAppAllowedOrigins.join('\n'))
  const [permissions, setPermissions] = useState(String(agent.miniAppPermissions || 0))
  const [saving, setSaving] = useState(false)

  const save = async () => {
    if (saving) return
    setSaving(true)
    try {
      const result = await onSave({ enabled, url: url.trim(), allowedOrigins: splitLines(originsText), permissions: Number(permissions) || 0 })
      if (result !== false) onClose()
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal title={translate('configure_mini_app')} onClose={onClose} busy={saving}>
      <label className="flex items-center justify-between rounded-lg border px-3 py-2 text-sm">
        <span>{translate('enable_mini_app')}</span>
        <input type="checkbox" checked={enabled} disabled={saving} onChange={(e) => setEnabled(e.target.checked)} />
      </label>
      <TextField label={translate('entry_url')} value={url} onChange={setUrl} placeholder="https://example.com/app" disabled={saving} />
      <TextAreaField label="Allowed Origins" value={originsText} onChange={setOriginsText} rows={4} placeholder={translate('one_origin_per_line')} disabled={saving} />
      <TextField label={translate('permission_bits')} value={permissions} onChange={setPermissions} placeholder="0" disabled={saving} />
      <DialogActions onCancel={onClose} onSave={save} saving={saving} />
    </Modal>
  )
}

function SecretDialog({ result, onClose }: { result: { title: string; value: string }; onClose: () => void }) {
  const copy = async () => {
    await navigator.clipboard.writeText(result.value)
    toast.success(translate('copied'))
  }

  return (
    <Modal title={result.title} onClose={onClose}>
      <div className="text-xs text-[var(--muted-foreground)]">{translate('this_value_is_shown_in')}</div>
      <div className="mt-3 rounded-lg bg-[var(--muted)] p-3 text-xs font-mono break-all select-text">{result.value}</div>
      <div className="mt-4 flex justify-end gap-2">
        <button onClick={copy} className="h-9 px-3 rounded-lg bg-[var(--primary)] text-[var(--primary-foreground)] text-xs flex items-center gap-1.5">
          <Copy size={14} /> {translate('copy')}
        </button>
        <button onClick={onClose} className="h-9 px-3 rounded-lg border text-xs hover:bg-[var(--muted)]">{translate('close')}</button>
      </div>
    </Modal>
  )
}

function Modal({ title, width = '520px', busy, onClose, children }: {
  title: string
  width?: string
  busy?: boolean
  onClose: () => void
  children: React.ReactNode
}) {
  return (
    <div className="fixed inset-0 z-modal flex items-center justify-center bg-black/50" onClick={() => { if (!busy) onClose() }}>
      <div className="max-h-[86vh] overflow-y-auto rounded-xl bg-[var(--popover)] border border-[var(--popover-border)] shadow-popover" style={{ width }} onClick={(e) => e.stopPropagation()}>
        <div className="sticky top-0 bg-[var(--popover)] border-b p-4 flex items-center justify-between">
          <div className="text-sm font-medium">{title}</div>
          <button disabled={busy} onClick={onClose} className="w-8 h-8 rounded-lg flex items-center justify-center hover:bg-[var(--muted)] disabled:opacity-50 disabled:cursor-default">
            <X size={16} />
          </button>
        </div>
        <div className="p-4 space-y-3">{children}</div>
      </div>
    </div>
  )
}

function DialogActions({ onCancel, onSave, saving }: { onCancel: () => void; onSave: () => void; saving?: boolean }) {
  return (
    <div className="mt-4 flex justify-end gap-2">
      <button disabled={saving} onClick={onCancel} className="h-9 px-4 rounded-lg border text-xs hover:bg-[var(--muted)] disabled:opacity-50 disabled:cursor-default">{translate('cancel')}</button>
      <button disabled={saving} onClick={onSave} className="h-9 px-4 rounded-lg bg-[var(--primary)] text-[var(--primary-foreground)] text-xs font-medium hover:opacity-90 disabled:opacity-60 disabled:cursor-default inline-flex items-center gap-1.5">
        {saving && <Loader2 size={14} className="animate-spin" />}
        {saving ? translate('saving') : translate('save')}
      </button>
    </div>
  )
}

function SelectField({ label, value, onChange, options, disabled }: {
  label: string
  value: number
  onChange: (value: number) => void
  options: Array<[number, string]>
  disabled?: boolean
}) {
  return (
    <label className="block">
      <span className="text-[11px] text-[var(--muted-foreground)]">{label}</span>
      <select disabled={disabled} value={value} onChange={(e) => onChange(Number(e.target.value))} className="mt-1 w-full h-9 rounded-lg bg-[var(--muted)] px-2 text-xs outline-none disabled:opacity-50">
        {options.map(([optionValue, label]) => <option key={optionValue} value={optionValue}>{label}</option>)}
      </select>
    </label>
  )
}

function TextField({ label, value, onChange, placeholder, disabled }: {
  label: string
  value: string
  onChange: (value: string) => void
  placeholder?: string
  disabled?: boolean
}) {
  return (
    <label className="block">
      <span className="text-[11px] text-[var(--muted-foreground)]">{label}</span>
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} disabled={disabled} className="mt-1 w-full h-9 rounded-lg bg-[var(--muted)] px-3 text-xs outline-none disabled:opacity-50" />
    </label>
  )
}

function TextAreaField({ label, value, onChange, rows, placeholder, disabled }: {
  label: string
  value: string
  onChange: (value: string) => void
  rows: number
  placeholder?: string
  disabled?: boolean
}) {
  return (
    <label className="block">
      <span className="text-[11px] text-[var(--muted-foreground)]">{label}</span>
      <textarea disabled={disabled} value={value} onChange={(e) => onChange(e.target.value)} rows={rows} placeholder={placeholder} className="mt-1 w-full rounded-lg bg-[var(--muted)] px-3 py-2 text-xs outline-none resize-none disabled:opacity-50" />
    </label>
  )
}

function InfoItem({ icon: Icon, label, value }: { icon: React.ElementType; label: string; value: string }) {
  return (
    <div className="rounded-lg border p-3 min-w-0">
      <div className="flex items-center gap-1.5 text-[11px] text-[var(--muted-foreground)]">
        <Icon size={13} /> {label}
      </div>
      <div className="text-xs font-medium mt-1 truncate">{value}</div>
    </div>
  )
}

function KeyValueGrid({ items }: { items: Array<[string, string]> }) {
  return (
    <div className="grid grid-cols-2 gap-x-6 gap-y-3">
      {items.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <div className="text-[11px] text-[var(--muted-foreground)]">{label}</div>
          <div className="text-xs font-medium mt-0.5 truncate">{value}</div>
        </div>
      ))}
    </div>
  )
}

function CommandTable({ commands }: { commands: Array<{ command: string; description: string }> }) {
  if (commands.length === 0) return <div className="text-xs text-[var(--muted-foreground)]">{translate('no_commands')}</div>
  return (
    <div className="rounded-lg border overflow-hidden">
      <div className="grid grid-cols-[160px_minmax(0,1fr)] bg-[var(--muted)] px-3 py-2 text-[11px] text-[var(--muted-foreground)]">
        <div>Command</div>
        <div>Description</div>
      </div>
      {commands.map((cmd) => (
        <div key={cmd.command} className="grid grid-cols-[160px_minmax(0,1fr)] px-3 py-2 border-t text-xs">
          <div className="font-mono text-[var(--primary)] truncate">{cmd.command}</div>
          <div className="text-[var(--muted-foreground)] truncate">{cmd.description}</div>
        </div>
      ))}
    </div>
  )
}

function Section({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="mt-7">
      <div className="flex items-center justify-between mb-3">
        <h3 className="text-sm font-medium">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  )
}

function SectionButton({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={onClick} className="h-8 px-3 rounded-lg border text-xs flex items-center gap-1.5 hover:bg-[var(--muted)]">
      <Edit3 size={13} /> {children}
    </button>
  )
}

function PrimaryButton({ icon: Icon, onClick, children, loading, disabled }: { icon: React.ElementType; onClick: () => void; children: React.ReactNode; loading?: boolean; disabled?: boolean }) {
  return (
    <button disabled={disabled || loading} onClick={onClick} className="h-9 px-4 rounded-lg bg-[var(--primary)] text-[var(--primary-foreground)] text-xs font-medium flex items-center gap-1.5 hover:opacity-90 disabled:opacity-60 disabled:cursor-default">
      {loading ? <Loader2 size={14} className="animate-spin" /> : <Icon size={14} />} {children}
    </button>
  )
}

function SecondaryButton({ icon: Icon, onClick, children, loading, disabled }: { icon: React.ElementType; onClick: () => void; children: React.ReactNode; loading?: boolean; disabled?: boolean }) {
  return (
    <button disabled={disabled || loading} onClick={onClick} className="h-9 px-3 rounded-lg border text-xs flex items-center gap-1.5 hover:bg-[var(--muted)] disabled:opacity-60 disabled:cursor-default">
      {loading ? <Loader2 size={14} className="animate-spin" /> : <Icon size={14} />} {children}
    </button>
  )
}

function splitLines(text: string): string[] {
  return text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
}
