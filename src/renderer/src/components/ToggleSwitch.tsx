interface ToggleSwitchProps {
  checked: boolean
  onChange: () => void
  ariaLabel: string
  disabled?: boolean
}

export default function ToggleSwitch({ checked, onChange, ariaLabel, disabled }: ToggleSwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={onChange}
      className={`w-11 h-6 rounded-full relative transition-colors disabled:opacity-50 disabled:cursor-default ${checked ? 'bg-[var(--primary)]' : 'bg-[var(--border)]'}`}
    >
      <div className={`w-5 h-5 bg-white rounded-full absolute top-0.5 transition-transform ${checked ? 'translate-x-[22px]' : 'translate-x-0.5'}`} />
    </button>
  )
}
