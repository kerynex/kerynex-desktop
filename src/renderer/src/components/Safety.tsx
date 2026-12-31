import { useEffect, useRef, useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import { useI18n } from '@/lib/i18n'
import { safetyClient, agentClient, getApiBaseUrl } from '@/lib/network/rpc-client'
import { useAuthStore } from '@/lib/stores/auth-store'
import type { MessageItem } from '@/lib/stores/message-store'
import type { SafetyCase, AgentGrant } from '@gen/api/v1/safety_service_pb'
import { MessageType } from '@gen/shared/v1/message_pb'

const button = 'rounded-lg px-3 py-2 bg-[var(--muted)] hover:opacity-80 disabled:opacity-40'
const field = 'border rounded-lg p-2 w-full bg-[var(--background)]'
const labels = new Map<string, [string, string]>([
  ['spam', ['Spam', '垃圾消息']],
  ['abuse', ['Harassment', '骚扰']],
  ['fraud', ['Fraud', '诈骗']],
  ['unsafe', ['Unsafe content', '危险内容']],
  ['other', ['Other', '其他']],
  ['support', ['Private support', '私密求助']],
  ['web_support', ['Web request', '网页求助']],
  ['moderation_notice', ['Moderation notice', '处置通知']],
  ['open', ['Pending', '待处理']],
  ['resolved', ['Resolved', '已解决']],
  ['dismissed', ['Dismissed', '已驳回']],
  ['restricted', ['Sending restricted', '发送受限']],
  ['restored', ['Sending restored', '已恢复发送']]
])

function useAction() {
  const { locale } = useI18n()
  const tr = (en: string, zh: string) => (locale === 'en' ? en : zh)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  async function run(task: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setStatus('')
    try {
      await task()
    } catch (e) {
      setStatus(
        String(e).includes('ACCOUNT_OWNERSHIP_PENDING')
          ? tr(
              'Transfer or dissolve your groups and remove your agents first.',
              '请先转让或解散自己创建的群，并处理名下的 Agent。'
            )
          : tr(
              'Request failed. Check access, verification code and service availability.',
              '操作失败，请核对权限、验证码及服务状态。'
            )
      )
    } finally {
      setBusy(false)
    }
  }
  const caseLabel = (value: string) => {
    const pair = labels.get(value)
    return pair ? tr(...pair) : value
  }
  return { tr, caseLabel, busy, status, setStatus, run }
}

export function MessageSafety({
  msg,
  own,
  onClose
}: {
  msg: MessageItem
  own: boolean
  onClose: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const { tr, caseLabel, run, busy, status, setStatus } = useAction()
  const [reason, setReason] = useState('spam')
  const [detail, setDetail] = useState('')
  const [agent, setAgent] = useState('')
  const [recipient, setRecipient] = useState('')
  const [include, setInclude] = useState(false)
  const [done, setDone] = useState(false)
  const attachment = [
    MessageType.IMAGE,
    MessageType.FILE,
    MessageType.AUDIO,
    MessageType.VIDEO
  ].includes(msg.msg_type)
  const target = { conversationId: BigInt(msg.conversation_id), messageId: BigInt(msg.message_id) }
  useEffect(() => {
    ref.current?.showModal()
  }, [])
  async function submit() {
    if (own) {
      const agentId = Number(agent)
      if (!recipient) {
        const info = await agentClient.getAgentInfo({ agentUserId: agentId })
        if (!info.agent?.user || info.agent.user.userId !== agentId) throw Error()
        setRecipient(info.agent.user.nickname + ' @' + info.agent.user.username)
        return
      }
      const res = await safetyClient.grantAgentAccess({
        ...target,
        agentId,
        ttlSeconds: 3600,
        includeAttachment: include
      })
      setStatus(
        tr('Shared for one hour. Grant #', '已授权一小时，授权编号 #') + String(res.grant?.grantId)
      )
    } else {
      const res = await safetyClient.reportMessage({ ...target, reason, detail })
      setStatus(tr('Report filed. Case #', '举报已受理，工单 #') + String(res.receipt?.caseId))
    }
    setDone(true)
  }
  return (
    <dialog
      ref={ref}
      aria-labelledby="safety-title"
      onCancel={onClose}
      className="m-auto rounded-xl bg-[var(--background)] text-[var(--foreground)] p-6 shadow-xl w-[410px] max-w-[90vw] backdrop:bg-black/40"
    >
      <div className="space-y-3 text-sm">
        <h2 id="safety-title" className="font-semibold text-base">
          {own ? tr('Share with an agent', '授权给 Agent') : tr('Report message', '举报消息')} #
          {msg.message_id}
        </h2>
        <p className="break-all text-xs">{getApiBaseUrl()}</p>
        {!done &&
          (own ? (
            <>
              <label>
                {tr('Agent user ID in this chat', '本会话中的 Agent 用户 ID')}
                <input
                  className={field}
                  disabled={busy}
                  value={agent}
                  inputMode="numeric"
                  onChange={(e) => {
                    setAgent(e.target.value)
                    setRecipient('')
                    setInclude(false)
                  }}
                />
              </label>
              {recipient && (
                <p className="font-semibold">
                  {recipient} · #{agent}
                </p>
              )}
              <p>
                {tr(
                  'This agent and its operator can receive this message for one hour. They may use an external AI and retain copies. Revoke future access in Settings. Other replies stay private.',
                  '仅授权这一条消息，时长一小时。Agent 运营方可能调用外部 AI 并保留副本。可在设置撤销后续访问，不含话题其他回复。'
                )}
              </p>
              {attachment && (
                <label>
                  <input
                    type="checkbox"
                    checked={include}
                    onChange={(e) => setInclude(e.target.checked)}
                  />{' '}
                  {tr('Allow attachment and thumbnail download', '允许下载附件与缩略图')}
                </label>
              )}
            </>
          ) : (
            <>
              <p>
                {tr(
                  'The server operator receives the message reference, reason and details. Do not include credentials.',
                  '服务运营方将收到消息定位信息、原因和补充说明，请勿填写凭据。'
                )}
              </p>
              <select
                className={field}
                aria-label={tr('Reason', '原因')}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              >
                {['spam', 'abuse', 'fraud', 'unsafe', 'other'].map((k) => (
                  <option key={k} value={k}>
                    {caseLabel(k)}
                  </option>
                ))}
              </select>
              <textarea
                className={field}
                maxLength={1000}
                placeholder={tr('Optional details', '补充说明（可选）')}
                value={detail}
                onChange={(e) => setDetail(e.target.value)}
              />
            </>
          ))}
        <p role="status">{status}</p>
        <div className="flex justify-end gap-2">
          <button className={button} onClick={onClose}>
            {tr('Close', '关闭')}
          </button>
          {!done && (
            <button
              className={button}
              disabled={
                busy ||
                (own &&
                  (!/^[1-9]\d{0,9}$/.test(agent) ||
                    Number(agent) > 2147483647 ||
                    (attachment && !include)))
              }
              onClick={() => void run(submit)}
            >
              {own
                ? recipient
                  ? tr('Allow for 1 hour', '确认授权一小时')
                  : tr('Verify recipient', '核对接收方')
                : tr('Submit report', '提交举报')}
            </button>
          )}
        </div>
      </div>
    </dialog>
  )
}

export default function Safety() {
  const { tr, caseLabel, busy, run, status, setStatus } = useAction()
  const [cases, setCases] = useState<SafetyCase[]>([])
  const [grants, setGrants] = useState<AgentGrant[]>([])
  const [detail, setDetail] = useState('')
  const [challenge, setChallenge] = useState('')
  const [code, setCode] = useState('')
  const [confirm, setConfirm] = useState(false)
  async function refresh() {
    const [a, b] = await Promise.all([safetyClient.listCases({}), safetyClient.listAgentGrants({})])
    setCases(a.cases)
    setGrants(b.grants)
  }
  useEffect(() => {
    void run(refresh)
  }, [])
  return (
    <div className="space-y-4 p-6 text-sm overflow-y-auto h-full">
      <h2 className="font-semibold text-base flex items-center gap-2">
        <ShieldCheck size={18} />
        {tr('Safety and support', '安全与支持')}
      </h2>
      <p className="break-all">{getApiBaseUrl()}</p>
      <p role="status" className="sticky top-0 bg-[var(--background)]">
        {status}
      </p>
      <button className={button} disabled={busy} onClick={() => void run(refresh)}>
        {tr('Refresh', '刷新')}
      </button>
      <h3>{tr('Agent access', 'Agent 数据授权')}</h3>
      <p>
        {tr(
          'Right-click your message to grant access. Revoking cannot remove copies or invalidate links already issued.',
          '右键自己的消息可授权。撤销不能收回已获取的副本或已签发的链接。'
        )}
      </p>
      {grants.map((g) => (
        <div key={String(g.grantId)} className="border rounded-lg p-3">
          Agent #{g.agentId} · {String(g.conversationId)} / #{String(g.messageId)}{' '}
          {g.includeAttachment && tr(' + file', '含附件')} ·{' '}
          {new Date(Number(g.expiresAt)).toLocaleString()}{' '}
          <button
            className={button}
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await safetyClient.revokeAgentAccess({ grantId: g.grantId })
                await refresh()
              })
            }
          >
            {tr('Revoke', '撤销')}
          </button>
        </div>
      ))}
      {grants.length > 0 && grants.length % 50 === 0 && (
        <button
          className={button}
          disabled={busy}
          onClick={() =>
            void run(async () =>
              setGrants([
                ...grants,
                ...(await safetyClient.listAgentGrants({ beforeId: grants.at(-1)?.grantId })).grants
              ])
            )
          }
        >
          {tr('Earlier grants', '更早授权')}
        </button>
      )}
      <h3>{tr('Private support and appeals', '私密支持与申诉')}</h3>
      <textarea
        className={field}
        maxLength={1000}
        placeholder={tr(
          'Describe the issue. Never include passwords or codes.',
          '请说明问题，不要填写密码或验证码。'
        )}
        value={detail}
        onChange={(e) => setDetail(e.target.value)}
      />
      <button
        className={button}
        disabled={busy || !detail.trim()}
        onClick={() =>
          void run(async () => {
            const result = await safetyClient.contactSupport({ detail: detail.trim() })
            setStatus(tr('Request received. Case #', '已受理，工单 #') + String(result.receipt?.caseId))
            setDetail('')
            await refresh()
          })
        }
      >
        {tr('Send to operator', '发送给运营方')}
      </button>
      {cases.map((c) => (
        <p key={String(c.caseId)} className="break-words">
          #{String(c.caseId)} · {caseLabel(c.reason)} · {caseLabel(c.status)} {c.response}
        </p>
      ))}
      {cases.length > 0 && cases.length % 50 === 0 && (
        <button
          className={button}
          disabled={busy}
          onClick={() =>
            void run(async () =>
              setCases([
                ...cases,
                ...(await safetyClient.listCases({ beforeId: cases.at(-1)?.caseId })).cases
              ])
            )
          }
        >
          {tr('Earlier cases', '更早工单')}
        </button>
      )}
      <h3 className="text-red-500">{tr('Delete account', '注销账号')}</h3>
      <p>
        {tr(
          'Permanent. All devices will be signed out. Profile and contacts are removed. Deletion queues your messages and uploads for removal. Other devices, external copies and backups may retain data.',
          '注销不可恢复，将撤销所有设备登录并清除账号资料与联系人。注销后将排队清理本人消息和上传文件，其他设备、外部副本与备份可能保留数据。'
        )}
      </p>
      {!challenge ? (
        <button
          className={button}
          disabled={busy}
          onClick={() =>
            void run(async () =>
              setChallenge((await safetyClient.requestAccountDeletion({})).challenge)
            )
          }
        >
          {tr('Send deletion code', '发送注销验证码')}
        </button>
      ) : (
        <>
          <input
            className={field}
            type="password"
            autoComplete="one-time-code"
            maxLength={6}
            placeholder={tr('Verification code', '注销验证码')}
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
          <label>
            <input
              type="checkbox"
              checked={confirm}
              onChange={(e) => setConfirm(e.target.checked)}
            />{' '}
            {tr('I understand deletion is permanent', '我了解注销无法恢复')}
          </label>
          <div className="flex gap-2">
            <button
              className={button}
              disabled={busy}
              onClick={() => {
                setCode('')
                setChallenge('')
                setConfirm(false)
                setStatus('')
              }}
            >
              {tr('Cancel', '取消')}
            </button>
            <button
              className={button + ' text-red-500'}
              disabled={busy || !confirm || !/^\d{6}$/.test(code)}
              onClick={() =>
                void run(async () => {
                  await safetyClient.deleteAccount({ challenge, code, confirm: true })
                  setCode('')
                  await useAuthStore.getState().logout()
                })
              }
            >
              {tr('Permanently delete', '永久注销')}
            </button>
          </div>
        </>
      )}
    </div>
  )
}
