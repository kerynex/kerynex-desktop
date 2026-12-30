import { useClientConfigStore } from '@/lib/stores/client-config-store'
import { useState, useRef, useEffect } from 'react'
import { Copy, Check, LogOut, Camera, Loader2, Pencil } from 'lucide-react'
import { FloatingPortal } from '@floating-ui/react'
import { useUserStore } from '@/lib/stores/user-store'
import { useAuthStore } from '@/lib/stores/auth-store'
import { userClient } from '@/lib/network/rpc-client'
import { uploadImage, MediaPurpose } from '@/lib/network/media-client'
import { logger } from '@/lib/logger'
import { toastRpcError } from '@/lib/rpc-error'
import { useConfirm } from '@/hooks/useConfirm'
import { useFloatingPopover } from '@/hooks/useFloatingPopover'
import Avatar from '@/components/Avatar'
import AvatarCropDialog from '@/components/AvatarCropDialog'
import { t as translate } from '@/lib/i18n'

interface Props {
  open: boolean
  onClose: () => void
  anchorRef: React.RefObject<HTMLElement | null>
}

export default function ProfilePopover({ open, onClose, anchorRef }: Props) {
  const mediaEnabled = useClientConfigStore((s) => s.features.media)
  const myProfile = useUserStore((s) => s.myProfile)
  const [copiedField, setCopiedField] = useState<string | null>(null)
  const [confirm, confirmDialog] = useConfirm()
  const [editing, setEditing] = useState<string | null>(null)
  const [editValue, setEditValue] = useState('')
  const [avatarUploading, setAvatarUploading] = useState(false)
  const [avatarCropFile, setAvatarCropFile] = useState<File | null>(null)
  const [profileSaving, setProfileSaving] = useState(false)
  const popoverRef = useRef<HTMLDivElement>(null)
  const avatarInputRef = useRef<HTMLInputElement>(null)

  const { refs, floatingStyle } = useFloatingPopover({
    anchorRef,
    placement: 'right-start',
    distance: 8,
    open
  })

  // Reset editing state when popover closes
  useEffect(() => {
    if (!open) {
      setEditing(null)
      setEditValue('')
      setProfileSaving(false)
      setAvatarCropFile(null)
    }
  }, [open])

  // Close on outside click
  useEffect(() => {
    if (!open) return
    const handler = (e: MouseEvent) => {
      if (document.querySelector('[aria-modal="true"]')) return
      if (
        popoverRef.current &&
        !popoverRef.current.contains(e.target as Node) &&
        anchorRef.current &&
        !anchorRef.current.contains(e.target as Node)
      ) {
        onClose()
      }
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [open, onClose, anchorRef])

  if (!open || !myProfile) return confirmDialog || null

  const handleAvatarChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    e.target.value = ''
    setAvatarCropFile(file)
  }

  const handleCroppedAvatar = async (file: File) => {
    setAvatarUploading(true)
    setAvatarCropFile(null)
    try {
      const fileInfo = await uploadImage(file, MediaPurpose.AVATAR)
      const publicUrl = fileInfo.publicUrl
      if (!publicUrl) throw new Error('Upload returned no public URL')

      const res = await userClient.updateProfile({ avatarUrl: publicUrl })
      if (res.profile) {
        const updated = { ...myProfile, avatar_url: res.profile.avatarUrl }
        useUserStore.getState().setMyProfile(updated)
        await window.api.db.myProfile.upsert(updated)
      }
    } catch (err) {
      logger.error('ProfilePopover', 'Avatar upload failed', err)
      toastRpcError(err, translate('failed_to_upload_avatar'))
    } finally {
      setAvatarUploading(false)
    }
  }

  const copyToClipboard = (text: string, field: string) => {
    navigator.clipboard.writeText(text)
    setCopiedField(field)
    setTimeout(() => setCopiedField(null), 1500)
  }

  const startEdit = (field: string, currentValue: string) => {
    if (profileSaving) return
    setEditing(field)
    setEditValue(currentValue || '')
  }

  const saveEdit = async () => {
    if (!editing || profileSaving) return
    let saved = false
    setProfileSaving(true)
    try {
      if (editing === 'nickname') {
        const res = await userClient.updateProfile({ nickname: editValue })
        if (res.profile) {
          const updated = { ...myProfile, nickname: res.profile.nickname }
          useUserStore.getState().setMyProfile(updated)
          await window.api.db.myProfile.upsert(updated)
          saved = true
        }
      } else if (editing === 'signature') {
        const res = await userClient.updateProfile({ signature: editValue })
        if (res.profile) {
          const updated = { ...myProfile, signature: res.profile.signature }
          useUserStore.getState().setMyProfile(updated)
          await window.api.db.myProfile.upsert(updated)
          saved = true
        }
      } else if (editing === 'username') {
        const res = await userClient.setUsername({ username: editValue })
        if (res.profile) {
          const updated = { ...myProfile, username: res.profile.username, can_change_username: 0 }
          useUserStore.getState().setMyProfile(updated)
          await window.api.db.myProfile.upsert(updated)
          saved = true
        }
      }
    } catch (err) {
      logger.error('ProfilePopover', 'Save failed', err)
      toastRpcError(err, translate('failed_to_save'))
    } finally {
      setProfileSaving(false)
    }
    if (saved) setEditing(null)
  }

  // Build info rows: only show login method (phone/email) that has a value
  const infoRows: Array<{ label: string; value: string; field: string; copyable: boolean }> = [
    { label: 'ID', value: String(myProfile.user_id), field: 'user_id', copyable: true }
  ]
  if (myProfile.phone) {
    infoRows.push({ label: translate('phone'), value: myProfile.phone, field: 'phone', copyable: true })
  }
  if (myProfile.email) {
    infoRows.push({ label: translate('email'), value: myProfile.email, field: 'email', copyable: true })
  }

  return (
    <>
      <FloatingPortal>
        <div
          ref={(node) => {
            if (node && refs.setFloating) refs.setFloating(node)
            ;(popoverRef as React.MutableRefObject<HTMLDivElement | null>).current = node
          }}
          style={floatingStyle}
          className="z-floating bg-[var(--popover)] border border-[var(--popover-border)] rounded-xl shadow-popover w-[300px] px-4 py-5"
        >
          {/* Avatar */}
          <div className="flex flex-col items-center mb-4">
            <div
              className={!mediaEnabled ? 'relative w-16 h-16' : 'relative w-16 h-16 cursor-pointer group'}
              onClick={() => mediaEnabled && !avatarUploading && avatarInputRef.current?.click()}
              title={!mediaEnabled ? undefined : translate('click_to_change_avatar')}
            >
              <Avatar
                userId={myProfile.user_id}
                nickname={myProfile.nickname}
                avatarUrl={myProfile.avatar_url}
                size="lg"
              />
              <div className="absolute inset-0 rounded-2xl bg-black/40 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                {avatarUploading ? (
                  <Loader2 size={20} className="text-white animate-spin" />
                ) : (
                  <Camera size={20} className="text-white" />
                )}
              </div>
            </div>
            <input
              ref={avatarInputRef}
              type="file"
              accept="image/jpeg,image/png,image/gif,image/webp"
              className="hidden"
              onChange={handleAvatarChange}
            />

            {/* Nickname — click to edit */}
            {editing === 'nickname' ? (
              <div className="flex items-center gap-1.5 mt-2">
                <input
                  value={editValue}
                  onChange={(e) => setEditValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') saveEdit()
                    if (e.key === 'Escape' && !profileSaving) setEditing(null)
                  }}
                  disabled={profileSaving}
                  spellCheck={false}
                  className="bg-[var(--muted)] rounded-lg px-2 py-1 text-sm outline-none border border-[var(--primary)] text-center w-[140px]"
                  autoFocus
                />
                <button
                  disabled={profileSaving}
                  onClick={() => setEditing(null)}
                  className="text-[10px] text-[var(--muted-foreground)] disabled:opacity-50"
                >
                  {translate('cancel')}
                </button>
                <button
                  disabled={profileSaving}
                  onClick={saveEdit}
                  className="text-[10px] text-[var(--primary)] disabled:opacity-60 inline-flex items-center gap-1"
                >
                  {profileSaving && <Loader2 size={10} className="animate-spin" />}
                  {profileSaving ? translate('saving') : translate('save')}
                </button>
              </div>
            ) : (
              <button
                onClick={() => startEdit('nickname', myProfile.nickname || '')}
                className="flex items-center gap-1 mt-2 group/nick hover:opacity-70 transition-opacity"
              >
                <h3 className="text-base font-semibold">{myProfile.nickname || 'Kerynex'}</h3>
                <Pencil
                  size={12}
                  className="text-[var(--muted-foreground)] opacity-0 group-hover/nick:opacity-100 transition-opacity"
                />
              </button>
            )}

            {/* Username — click to edit (only if can_change_username) */}
            {editing === 'username' ? (
              <div className="flex items-center gap-1.5 mt-1">
                <div className="flex items-center bg-[var(--muted)] rounded-lg border border-[var(--primary)]">
                  <span className="text-xs text-[var(--muted-foreground)] pl-2">@</span>
                  <input
                    value={editValue}
                    onChange={(e) => setEditValue(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') saveEdit()
                      if (e.key === 'Escape' && !profileSaving) setEditing(null)
                    }}
                    disabled={profileSaving}
                    spellCheck={false}
                    className="bg-transparent rounded-r-lg px-1 py-0.5 text-xs outline-none w-[120px]"
                    autoFocus
                  />
                </div>
                <button
                  disabled={profileSaving}
                  onClick={() => setEditing(null)}
                  className="text-[10px] text-[var(--muted-foreground)] disabled:opacity-50"
                >
                  {translate('cancel')}
                </button>
                <button
                  disabled={profileSaving}
                  onClick={saveEdit}
                  className="text-[10px] text-[var(--primary)] disabled:opacity-60 inline-flex items-center gap-1"
                >
                  {profileSaving && <Loader2 size={10} className="animate-spin" />}
                  {profileSaving ? translate('saving') : translate('save')}
                </button>
              </div>
            ) : myProfile.username ? (
              myProfile.can_change_username ? (
                <button
                  onClick={() => startEdit('username', myProfile.username || '')}
                  className="flex items-center gap-1 mt-0.5 group/user hover:opacity-70 transition-opacity"
                >
                  <span className="text-xs text-[var(--muted-foreground)]">
                    @{myProfile.username}
                  </span>
                  <Pencil
                    size={10}
                    className="text-[var(--muted-foreground)] opacity-0 group-hover/user:opacity-100 transition-opacity"
                  />
                </button>
              ) : (
                <span className="text-xs text-[var(--muted-foreground)] mt-0.5">
                  @{myProfile.username}
                </span>
              )
            ) : myProfile.can_change_username ? (
              <button
                onClick={() => startEdit('username', '')}
                className="text-xs text-[var(--primary)] mt-0.5 hover:opacity-70 transition-opacity"
              >
                {translate('set_username')}
              </button>
            ) : null}
            {editing === 'username' && (
              <span className="text-[10px] text-[var(--muted-foreground)] mt-0.5">
                {translate('username_cannot_be_changed_after')}
              </span>
            )}
          </div>

          {/* Info rows — ID + login method only */}
          <div className="space-y-0.5 bg-[var(--muted)]/40 rounded-lg px-3 py-1">
            {infoRows.map(({ label, value, field, copyable }) => (
              <div key={field} className="flex items-center h-9 group">
                <div className="text-xs text-[var(--muted-foreground)] w-14 shrink-0">{label}</div>
                <div className="flex items-center gap-1.5 min-w-0 flex-1">
                  <span className="text-xs truncate flex-1">{value}</span>
                  {copyable && (
                    <button
                      onClick={() => copyToClipboard(value, field)}
                      className="opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity text-[var(--muted-foreground)] hover:text-[var(--foreground)] shrink-0"
                      title={translate('copy')}
                    >
                      {copiedField === field ? (
                        <Check size={12} className="text-green-500" />
                      ) : (
                        <Copy size={12} />
                      )}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* Signature */}
          <div className="mt-3 bg-[var(--muted)]/40 rounded-lg px-3 py-2.5 group">
            <div className="flex items-center justify-between mb-1">
              <span className="text-xs text-[var(--muted-foreground)]">{translate('signature')}</span>
              {editing !== 'signature' && (
                <button
                  onClick={() => startEdit('signature', myProfile.signature || '')}
                  className="text-[10px] text-[var(--primary)] opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity"
                >
                  {translate('edit')}
                </button>
              )}
            </div>
            {editing === 'signature' ? (
              <div className="flex flex-col gap-1.5">
                <textarea
                  value={editValue}
                  onChange={(e) => setEditValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape' && !profileSaving) setEditing(null)
                  }}
                  disabled={profileSaving}
                  spellCheck={false}
                  rows={2}
                  className="bg-[var(--background)] rounded-md px-2 py-1.5 text-xs outline-none border border-[var(--primary)] resize-none w-full"
                  autoFocus
                />
                <div className="flex justify-end gap-2">
                  <button
                    disabled={profileSaving}
                    onClick={() => setEditing(null)}
                    className="text-[10px] text-[var(--muted-foreground)] disabled:opacity-50"
                  >
                    {translate('cancel')}
                  </button>
                  <button
                    disabled={profileSaving}
                    onClick={saveEdit}
                    className="text-[10px] text-[var(--primary)] disabled:opacity-60 inline-flex items-center gap-1"
                  >
                    {profileSaving && <Loader2 size={10} className="animate-spin" />}
                    {profileSaving ? translate('saving') : translate('save')}
                  </button>
                </div>
              </div>
            ) : (
              <p className="text-xs text-[var(--foreground)]/70 leading-relaxed">
                {myProfile.signature || translate('no_signature_yet')}
              </p>
            )}
          </div>

          {/* Logout */}
          <div className="border-t border-[var(--border)] mt-4 pt-3">
            <button
              onClick={async () => {
                if (
                  !(await confirm({
                    title: translate('log_out'),
                    message: translate('you_will_return_to_the_login'),
                    danger: true,
                    confirmText: translate('log_out_2')
                  }))
                )
                  return
                await useAuthStore.getState().logout()
              }}
              className="flex items-center justify-center gap-1.5 w-full py-1.5 rounded-lg text-[13px] text-red-500 hover:bg-red-500/8 transition-colors"
            >
              <LogOut size={14} />
              {translate('log_out_2')}
            </button>
          </div>
        </div>
      </FloatingPortal>
      {confirmDialog}
      {avatarCropFile && (
        <AvatarCropDialog
          file={avatarCropFile}
          title={translate('adjust_avatar')}
          onCancel={() => setAvatarCropFile(null)}
          onConfirm={handleCroppedAvatar}
        />
      )}
    </>
  )
}
