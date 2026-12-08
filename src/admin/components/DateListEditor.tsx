import { useRef, useState } from 'react'
import CalendarPicker from '../../components/CalendarPicker'
import ConfirmDialog from '../../components/ConfirmDialog'
import { getCalendarPopoverPosition } from '../../components/popoverPosition'

const WEEK_DAYS = ['日', '月', '火', '水', '木', '金', '土']

function formatDate(date: string): string {
  const d = new Date(date + 'T00:00:00Z')
  const m = d.getUTCMonth() + 1
  const day = d.getUTCDate()
  const wd = WEEK_DAYS[d.getUTCDay()]
  return `${date} (${m}/${day} ${wd})`
}

type Props = {
  dates: string[]
  onChange: (dates: string[]) => void
  emptyText?: string
  min?: string
  label?: string
  conflictDates?: string[]
  conflictLabel?: string
  onMoveConflict?: (date: string) => void
  isDateDisabled?: (date: string) => boolean
  isRemovalDisabled?: (date: string) => boolean
}

export default function DateListEditor({
  dates, onChange, emptyText, min, label = '日付を選択して追加',
  conflictDates = [], conflictLabel, onMoveConflict, isDateDisabled, isRemovalDisabled,
}: Props) {
  const [open, setOpen] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [pendingConflictDate, setPendingConflictDate] = useState<string | null>(null)
  const [pos, setPos] = useState({ top: 0, left: 0 })
  const triggerRef = useRef<HTMLButtonElement>(null)

  function handleSelect(date: string) {
    setErr(null)
    if (dates.includes(date)) {
      if (isRemovalDisabled?.(date)) return
      onChange(dates.filter((d) => d !== date))
      return
    }
    if (isDateDisabled?.(date)) return
    if (conflictDates.includes(date)) {
      setPendingConflictDate(date)
      return
    }
    onChange([...dates, date].sort())
  }

  async function moveConflictDate(date: string) {
    onMoveConflict?.(date)
    onChange([...dates, date].sort())
    setPendingConflictDate(null)
  }

  function remove(d: string) {
    onChange(dates.filter((x) => x !== d))
  }

  function toggleCalendar() {
    if (!open && triggerRef.current) {
      setPos(getCalendarPopoverPosition(triggerRef.current, { gap: 4 }))
    }
    setOpen((o) => !o)
  }

  return (
    <div>
      <div className="relative mb-2">
        <button
          ref={triggerRef}
          type="button"
          aria-label={label}
          onClick={toggleCalendar}
          className="text-input w-auto flex items-center gap-2 cursor-pointer"
        >
          <span className="icon text-ink-pale" style={{ fontSize: 18 }}>calendar_today</span>
          <span className="text-ink-pale">{label}</span>
        </button>

        {open && (
          <>
            <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
            <div className="fixed z-20" style={{ top: pos.top, left: pos.left }}>
              <CalendarPicker
                min={min}
                isDateDisabled={isDateDisabled}
                selectedDates={dates}
                onChange={(date) => { handleSelect(date); setErr(null) }}
              />
            </div>
          </>
        )}
      </div>

      {err && <div className="text-danger text-[0.85rem] mb-2">{err}</div>}

      {dates.length === 0
        ? <div className="text-ink-pale text-[0.85rem]">{emptyText ?? '登録なし'}</div>
        : (
          <div className="flex flex-wrap gap-1.5">
            {dates.map((d) => (
              <div key={d} className="inline-flex items-center gap-1.5 bg-bg border border-line rounded-full pl-3 pr-1.5 py-1 text-[0.85rem]">
                <span>{formatDate(d)}</span>
                <button
                  onClick={() => remove(d)}
                  title="削除"
                  disabled={isRemovalDisabled?.(d)}
                  className="bg-transparent border-0 cursor-pointer text-ink-pale inline-flex p-0.5 rounded-full hover:text-danger hover:bg-danger-light disabled:opacity-40 disabled:cursor-default"
                >
                  <span className="icon icon-sm">close</span>
                </button>
              </div>
            ))}
          </div>
        )}

      {pendingConflictDate && (
        <ConfirmDialog
          title="日付の設定を移動しますか？"
          message={`${formatDate(pendingConflictDate)} は${conflictLabel ?? '別の設定'}に登録されています。こちらに変更しますか？`}
          confirmLabel="変更"
          onClose={() => setPendingConflictDate(null)}
          onConfirm={() => moveConflictDate(pendingConflictDate)}
        />
      )}
    </div>
  )
}
