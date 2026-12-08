import { useEffect, useState, useMemo, useCallback } from 'react'
import { useBlocker, useOutletContext } from 'react-router-dom'
import { adminFetch } from '../auth'
import { getPageCache, setPageCache } from '../pageCache'
import TimeSlotsEditor, { findConflicts, type TimeSlot, type TimeSlotPreset } from '../components/TimeSlotsEditor'
import DateListEditor from '../components/DateListEditor'
import PerDayScheduleEditor, { findAllConflicts, type PerDaySchedule } from '../components/PerDayScheduleEditor'
import ConfirmDialog from '../../components/ConfirmDialog'
import DatePicker from '../../components/DatePicker'
import { useToast } from '../../contexts/ToastContext'
import FacilitySettingsChanges, { countFacilitySettingsChanges } from '../components/FacilitySettingsChanges'
import { facilityDateSelection } from '../facilityDateSelection'
import type { AdminMe } from '../AdminLayout'
import { changedFacilityDates } from '../../../lib/facilityDateChanges'

type KobuSettingsCore = {
  availableDays:  number[]
  extraDates:     string[]
  excludedDates:  string[]
  timeSlots:      TimeSlot[]
  perDaySchedule: PerDaySchedule
}

type KobuSettingsResponse = KobuSettingsCore & {
  scheduledChanges?: (KobuSettingsCore & { effectiveFrom: string })[]
  timePresets?: TimePreset[]
}

type TimePreset = { label: string; startTime: string; endTime: string }

const WEEK_DAYS = ['日', '月', '火', '水', '木', '金', '土']

function todayJST(): string {
  return new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10)
}

function emptySchedule(): PerDaySchedule {
  return { enabled: false, byWeekday: {}, byDate: {} }
}

const SETTINGS_CACHE_KEY = 'settings:kobu'

export default function KobuSettings() {
  const restricted = !useOutletContext<AdminMe>().isAdmin
  const cached = getPageCache<KobuSettingsResponse>(SETTINGS_CACHE_KEY)
  const [current, setCurrent]               = useState<KobuSettingsResponse | null>(cached ?? null)
  const [availableDays, setAvailableDays]   = useState<number[]>(cached?.availableDays ?? [0,1,2,3,4,5,6])
  const [extraDates, setExtraDates]         = useState<string[]>(cached?.extraDates ?? [])
  const [excludedDates, setExcludedDates]   = useState<string[]>(cached?.excludedDates ?? [])
  const [timeSlots, setTimeSlots]           = useState<TimeSlot[]>(cached?.timeSlots ?? [])
  const [perDaySchedule, setPerDaySchedule] = useState<PerDaySchedule>(cached?.perDaySchedule ?? emptySchedule())
  const [effectiveFrom, setEffectiveFrom]   = useState<string>(todayJST())
  const [editingScheduled, setEditingScheduled]     = useState(false)
  const [editingScheduledDate, setEditingScheduledDate] = useState<string | null>(null)
  const [saving, setSaving]                 = useState(false)
  const [message, setMessage]               = useState<{ type: 'success' | 'error'; text: string } | null>(null)
  const [step, setStep]                     = useState<'editing' | 'confirming'>('editing')
  const [presets, setPresets]               = useState<TimeSlotPreset[]>([])
  const [timePresets, setTimePresets]       = useState<TimePreset[]>([])
  const [presetSaving, setPresetSaving]     = useState(false)
  const [presetMessage, setPresetMessage]   = useState<{ type: 'success' | 'error'; text: string } | null>(null)
  const [cancelTarget, setCancelTarget]     = useState<string | null>(null)
  const { showToast } = useToast()

  useEffect(() => { load(); if (!restricted) loadPresets() }, [])

  async function loadPresets() {
    try {
      const res = await adminFetch('/api/admin/time-slot-presets')
      if (res.ok) setPresets((await res.json()).presets ?? [])
    } catch { /* ignore */ }
  }

  async function savePreset(name: string, slots: TimeSlot[]) {
    const res = await adminFetch('/api/admin/time-slot-presets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, timeSlots: slots }),
    })
    if (!res.ok) {
      const err = await res.json().catch(() => ({}))
      setMessage({ type: 'error', text: err.error ?? 'プリセットの保存に失敗しました' })
      return
    }
    await loadPresets()
  }

  async function deletePreset(id: string) {
    const res = await adminFetch(`/api/admin/time-slot-presets/${id}`, { method: 'DELETE' })
    if (res.ok) await loadPresets()
  }

  function applyToForm(s: KobuSettingsCore) {
    setAvailableDays(s.availableDays)
    setTimeSlots(s.timeSlots)
    setExtraDates(s.extraDates ?? [])
    setExcludedDates(s.excludedDates ?? [])
    setPerDaySchedule(s.perDaySchedule ?? emptySchedule())
  }

  async function load(resetForm = false) {
    const res = await adminFetch('/api/admin/kobu-settings')
    if (!res.ok) { setMessage({ type: 'error', text: '設定の取得に失敗しました' }); return }
    const data = (await res.json()) as KobuSettingsResponse
    setCurrent(data)
    setPageCache<KobuSettingsResponse>(SETTINGS_CACHE_KEY, data)
    setTimePresets(data.timePresets ?? [])
    if (resetForm || !editingScheduled) applyToForm(data)
  }

  async function saveTimePresets(updated: TimePreset[]) {
    setPresetSaving(true)
    setPresetMessage(null)
    try {
      const res = await adminFetch('/api/admin/kobu-settings/presets', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ timePresets: updated }),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        setPresetMessage({ type: 'error', text: err.error ?? '保存に失敗しました' })
        return
      }
      setTimePresets(updated)
      showToast('プリセットを保存しました')
    } catch {
      setPresetMessage({ type: 'error', text: '保存に失敗しました' })
    } finally {
      setPresetSaving(false)
    }
  }

  const scheduledChanges = current?.scheduledChanges ?? []

  function loadScheduledForEdit(change: KobuSettingsCore & { effectiveFrom: string }) {
    if (!current) return
    applyToForm({
      ...change,
      extraDates: current.extraDates,
      excludedDates: current.excludedDates,
      perDaySchedule: { ...change.perDaySchedule, byDate: current.perDaySchedule.byDate },
    })
    setEffectiveFrom(change.effectiveFrom)
    setEditingScheduled(true)
    setEditingScheduledDate(change.effectiveFrom)
    setMessage(null)
  }

  function cancelEditScheduled() {
    if (!current) return
    applyToForm(current)
    setEffectiveFrom(todayJST())
    setEditingScheduled(false)
    setEditingScheduledDate(null)
  }

  function toggleDay(d: number) {
    setAvailableDays((prev) =>
      prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d].sort()
    )
  }

  const changes = useMemo(() => {
    const baseline = editingScheduled
      ? scheduledChanges.find((change) => change.effectiveFrom === editingScheduledDate) ?? current
      : current
    return countFacilitySettingsChanges(
      baseline,
      { availableDays, extraDates, excludedDates, timeSlots, perDaySchedule },
      current,
      effectiveFrom,
      editingScheduled ? editingScheduledDate : null,
    )
  }, [current, scheduledChanges, editingScheduled, editingScheduledDate, availableDays, extraDates, excludedDates, timeSlots, perDaySchedule, effectiveFrom])
  const changeCount = (restricted ? 0 : changes.recurring) + changes.dated
  const isDirty = changeCount > 0
  const { isExtraDateDisabled, isExcludedDateDisabled } = facilityDateSelection(
    current?.availableDays ?? availableDays,
    scheduledChanges,
    changes.recurring > 0 && effectiveFrom ? { effectiveFrom, availableDays } : null,
    editingScheduledDate,
    extraDates,
    excludedDates,
  )

  const effectiveDirty = isDirty

  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => { if (effectiveDirty) e.preventDefault() }
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [effectiveDirty])

  const blocker = useBlocker(
    useCallback(({ currentLocation, nextLocation }: { currentLocation: { pathname: string }; nextLocation: { pathname: string } }) =>
      effectiveDirty && currentLocation.pathname !== nextLocation.pathname,
    [effectiveDirty])
  )

  const hasDateOverlap      = extraDates.some((d) => excludedDates.includes(d))
  const defaultConflicts    = findConflicts(timeSlots)

  function goToConfirm() {
    if (!isDirty) return
    setMessage(null)
    if (restricted && (!effectiveFrom || effectiveFrom < todayJST() || [
      ...changedFacilityDates(current?.extraDates ?? [], extraDates),
      ...changedFacilityDates(current?.excludedDates ?? [], excludedDates),
    ].some((date) => date < effectiveFrom))) {
      setMessage({ type: 'error', text: '適用日は今日以降を指定し、適用日より前の日付は変更しないでください' })
      return
    }
    if (changes.recurring > 0 && (timeSlots.length === 0 || timeSlots.some((s) => !s.label.trim() || !s.value.trim()))) {
      setMessage({ type: 'error', text: '営業時間枠を全て入力してください' })
      return
    }
    if (changes.recurring > 0 && defaultConflicts.size > 0) {
      setMessage({ type: 'error', text: '営業時間枠が重複しています' })
      return
    }
    if (!restricted && findAllConflicts({
      ...perDaySchedule,
      byWeekday: changes.recurring > 0 ? perDaySchedule.byWeekday : {},
      byDate: changes.dated > 0 ? perDaySchedule.byDate : {},
    })) {
      setMessage({ type: 'error', text: '曜日/日付別の営業時間に未入力または重複があります' })
      return
    }
    if (changes.dated > 0 && hasDateOverlap) {
      setMessage({ type: 'error', text: '同じ日付が追加日と除外日の両方に指定されています' })
      return
    }
    if (extraDates.some((date) => !current?.extraDates.includes(date) && isExtraDateDisabled(date)) ||
        excludedDates.some((date) => !current?.excludedDates.includes(date) && isExcludedDateDisabled(date))) {
      setMessage({ type: 'error', text: '追加日・除外日を、対象日の登録可能曜日に合わせて選び直してください' })
      return
    }
    if (changes.recurring > 0 && (!effectiveFrom || effectiveFrom < todayJST())) {
      setMessage({ type: 'error', text: '適用日は今日以降を指定してください' })
      return
    }
    setStep('confirming')
  }

  async function save() {
    setSaving(true)
    try {
      const res = await adminFetch('/api/admin/kobu-settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(restricted ? { extraDates, excludedDates, effectiveFrom } : {
          availableDays, extraDates, excludedDates, timeSlots, perDaySchedule, effectiveFrom,
          previousEffectiveFrom: editingScheduledDate,
          saveRecurring: changes.recurring > 0,
          saveDated: changes.dated > 0,
        }),
      })
      if (!res.ok) throw new Error((await res.json()).error ?? '保存に失敗しました')
      const result = await res.json()
      showToast(
        result.effectiveFrom
          ? `設定を保存しました（${result.effectiveFrom} 以降の予約に適用）`
          : '日付別の設定を反映しました'
      )
      setEditingScheduled(false)
      setEditingScheduledDate(null)
      setStep('editing')
      setEffectiveFrom(todayJST())
      await load(true)
    } catch (err: any) {
      setMessage({ type: 'error', text: err.message })
      setStep('editing')
    } finally {
      setSaving(false)
    }
  }

  async function execCancelScheduled() {
    if (!cancelTarget) return
    const res = await adminFetch(`/api/admin/kobu-settings/scheduled?date=${encodeURIComponent(cancelTarget)}`, { method: 'DELETE' })
    if (!res.ok) throw new Error('取り消しに失敗しました')
    setCancelTarget(null)
    showToast('予約済みの変更を取り消しました')
    setEditingScheduled(false)
    setEditingScheduledDate(null)
    setEffectiveFrom(todayJST())
    await load(true)
  }

  if (step === 'confirming') return (
    <div>
      <div className="flex items-center gap-2 mb-1">
        <button className="btn-icon-nav" onClick={() => setStep('editing')} disabled={saving}>
          <span className="icon">arrow_back</span>
        </button>
        <h1 className="text-2xl font-bold">設定 - 工部室</h1>
      </div>
      <p className="text-[0.88rem] text-ink-sub mb-6 ml-11">保存内容の確認</p>

      <div className="admin-card">
        <table className="w-full text-[0.9rem]">
          <tbody>
            {([
              ['適用日',       restricted || changes.recurring > 0 ? effectiveFrom : '即時反映'],
              ['利用可能曜日', availableDays.length === 0 ? 'なし' : availableDays.map(d => WEEK_DAYS[d]).join('・')],
              ['営業時間枠',   `${timeSlots.length}件`],
              ['追加日',       `${extraDates.length}件`],
              ['除外日',       `${excludedDates.length}件`],
              ['曜日/日付別',  perDaySchedule.enabled ? '有効' : '無効'],
            ] as [string, string][]).filter(([label]) => !restricted || ['適用日', '追加日', '除外日'].includes(label)).map(([label, value]) => (
              <tr key={label} className="border-b border-line last:border-0">
                <td className="py-3 pr-4 text-ink-sub font-medium w-36 text-[0.88rem]">{label}</td>
                <td className="py-3 font-semibold text-ink">{value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {message && <div className="banner-error">{message.text}</div>}

      <div className="flex gap-3">
        <button className="btn-outline flex-1 max-w-[180px]" onClick={() => setStep('editing')} disabled={saving}>
          修正
        </button>
        <button className="btn-primary flex-1 max-w-[180px]" onClick={save} disabled={saving}>
          {saving ? '保存中...' : '保存'}
        </button>
      </div>
    </div>
  )

  return (
    <div className={`pb-80 ${!current ? 'skeleton-layout' : ''}`} aria-busy={!current} ref={(el) => { if (el) el.inert = !current }}>
      <FacilitySettingsChanges count={changeCount} />
      <h1 className="text-2xl font-bold mb-6">設定 - 工部室</h1>

      {message && <div className="banner-error">{message.text}</div>}

      <fieldset disabled={restricted} className={`border-0 m-0 p-0 min-w-0 ${restricted ? 'opacity-50' : ''}`}>
      {editingScheduled && (
        <div className="banner-warn">
          <span className="icon icon-sm align-middle">edit</span>
          {' '}{editingScheduledDate ? `${editingScheduledDate} の` : ''}適用予定の変更を編集中（保存すると上書きされます）
          <button className="btn-outline w-auto px-2.5 py-1 ml-3 text-[0.8rem]" onClick={cancelEditScheduled}>
            キャンセル
          </button>
        </div>
      )}

      {scheduledChanges.length > 0 && !editingScheduled && (
        <div className="bg-warn-light border border-warn rounded-xl p-5 mb-4 shadow-[var(--shadow-card-sm)]">
          <div className="flex justify-between items-center mb-3 gap-2 flex-wrap">
            <strong className="text-warn">
              <span className="icon align-middle">schedule</span> 適用予定の変更
            </strong>
            <span className="text-[0.85rem] text-warn">{scheduledChanges.length}件</span>
          </div>
          <div className="flex flex-col gap-2">
            {scheduledChanges.map((change) => (
              <div key={change.effectiveFrom} className="bg-surface/70 border border-warn/50 rounded-lg p-3">
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div className="text-[0.9rem] text-ink-sub">
                    適用日: <strong>{change.effectiveFrom}</strong>
                    {' / '}
                    曜日: <strong>{change.availableDays.map((d) => WEEK_DAYS[d]).join('・') || 'なし'}</strong>
                  </div>
                  <div className="flex gap-2 shrink-0">
                    <button
                      className="btn-icon-nav"
                      onClick={() => loadScheduledForEdit(change)}
                      aria-label={`${change.effectiveFrom}の適用予定を編集`}
                      title="編集"
                    >
                      <span className="icon">edit</span>
                    </button>
                    <button
                      className="btn-icon-danger"
                      onClick={() => setCancelTarget(change.effectiveFrom)}
                      aria-label={`${change.effectiveFrom}の適用予定を取り消し`}
                      title="取り消し"
                    >
                      <span className="icon">delete</span>
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="admin-card">
        <h2 className="text-base font-bold mb-3">利用可能曜日</h2>
        <div className="flex gap-2 flex-wrap">
          {WEEK_DAYS.map((label, i) => {
            const selected = availableDays.includes(i)
            return (
              <label key={i}
                className={
                  'flex items-center justify-center w-12 h-12 rounded-full border-2 font-semibold cursor-pointer transition select-none ' +
                  (selected ? 'bg-brand border-brand text-white' : 'bg-[#fafafa] border-line hover:border-brand')
                }>
                <input type="checkbox" checked={selected} onChange={() => toggleDay(i)} className="hidden" />
                {label}
              </label>
            )
          })}
        </div>
      </div>

      <div className="admin-card">
        <h2 className="text-base font-bold mb-3">デフォルト営業時間枠</h2>
        <p className="text-[0.85rem] text-ink-sub mb-3">
          全ての日で使用される基本の営業時間枠です。曜日や日付別に上書きする場合は下の設定で。
        </p>
        <TimeSlotsEditor
          slots={timeSlots}
          onChange={setTimeSlots}
          conflictSet={defaultConflicts}
          presets={presets}
          onSavePreset={savePreset}
          onDeletePreset={deletePreset}
        />
        {defaultConflicts.size > 0 && (
          <div className="mt-2 text-danger text-[0.85rem]">
            <span className="icon icon-sm align-middle">warning</span>
            {' '}時間枠が重複しています
          </div>
        )}
        <div className="mt-5 border-t border-line pt-4">
          <h3 className="font-bold mb-3">営業時間の例外設定</h3>
        <PerDayScheduleEditor
          schedule={perDaySchedule}
          onChange={setPerDaySchedule}
          defaultSlots={timeSlots}
          availableDays={availableDays}
          extraDates={extraDates}
          excludedDates={excludedDates}
          presets={presets}
          onSavePreset={savePreset}
          onDeletePreset={deletePreset}
          immediateDateRules
        />
        </div>
      </div>

      </fieldset>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="admin-card">
          <h2 className="text-base font-bold mb-3">追加日 <span className="text-xs font-medium text-brand">即時反映</span></h2>
          <p className="text-[0.85rem] text-ink-sub mb-3">
            登録不可能曜日のうち、除外日に指定されていない日を追加できます。
          </p>
          <DateListEditor
            dates={extraDates}
            onChange={setExtraDates}
            min={restricted && effectiveFrom > todayJST() ? effectiveFrom : todayJST()}
            emptyText="追加日なし"
            label="予約可能にする日を選択"
            isDateDisabled={isExtraDateDisabled}
            isRemovalDisabled={(date) => restricted && date < effectiveFrom}
          />
        </div>

        <div className="admin-card">
          <h2 className="text-base font-bold mb-3">除外日 <span className="text-xs font-medium text-brand">即時反映</span></h2>
          <p className="text-[0.85rem] text-ink-sub mb-3">
            登録可能曜日のうち、追加日に指定されていない日を除外できます。
          </p>
          <DateListEditor
            dates={excludedDates}
            onChange={setExcludedDates}
            min={restricted && effectiveFrom > todayJST() ? effectiveFrom : todayJST()}
            emptyText="除外日なし"
            label="予約不可にする日を選択"
            isDateDisabled={isExcludedDateDisabled}
            isRemovalDisabled={(date) => restricted && date < effectiveFrom}
          />

          {hasDateOverlap && (
            <p className="mt-2 text-danger text-[0.85rem]">
              <span className="icon icon-sm align-middle">warning</span>
              {' '}同じ日付が追加日と除外日の両方に指定されています
            </p>
          )}
        </div>
      </div>

      <div className="admin-card">
        <h2 className="text-base font-bold mb-3">適用日</h2>
        <p className="text-[0.85rem] text-ink-sub mb-3">
          {restricted ? '変更できるのは、指定日以降が予約対象日の追加日・除外日です。保存すると即時反映します。'
            : '営業曜日、通常の時間枠、曜日別ルールは、指定日以降の予約に適用します。追加日・除外日・特定日ルールは保存時に反映します。'}
        </p>
        <DatePicker value={effectiveFrom} onChange={setEffectiveFrom} min={todayJST()} />
      </div>

      <button className="btn-primary max-w-[300px]" onClick={goToConfirm} disabled={!isDirty}>
        {editingScheduled ? '上書き内容を確認する' : '確認する'}
      </button>

      <hr className="border-line my-6" />

      <fieldset disabled={restricted} className={`border-0 m-0 p-0 min-w-0 ${restricted ? 'opacity-50' : ''}`}>
      <div className="admin-card">
        <h2 className="text-base font-bold mb-1">時間プリセット</h2>
        <p className="text-[0.85rem] text-ink-sub mb-4">
          ユーザーが予約時にワンタップで適用できる時間枠のショートカットです。この設定は即時反映されます。
        </p>

        <div className="flex flex-col gap-2 mb-2">
          {timePresets.map((p, i) => (
            <div key={i} className="grid grid-cols-[1fr_110px_110px_auto] gap-2 items-center p-1.5 rounded-lg bg-bg border border-line">
              <input
                className="text-input py-1.5 text-[0.88rem]"
                placeholder="ラベル（例：午前）"
                value={p.label}
                onChange={e => setTimePresets(prev => prev.map((x, j) => j === i ? { ...x, label: e.target.value } : x))}
              />
              <input
                className="text-input py-1.5 text-[0.88rem]"
                type="time"
                value={p.startTime}
                onChange={e => setTimePresets(prev => prev.map((x, j) => j === i ? { ...x, startTime: e.target.value } : x))}
              />
              <input
                className="text-input py-1.5 text-[0.88rem]"
                type="time"
                value={p.endTime}
                onChange={e => setTimePresets(prev => prev.map((x, j) => j === i ? { ...x, endTime: e.target.value } : x))}
              />
              <button
                className="btn-icon-danger"
                onClick={() => setTimePresets(prev => prev.filter((_, j) => j !== i))}
              >
                <span className="icon">delete</span>
              </button>
            </div>
          ))}
        </div>

        <button
          className="btn-outline w-auto px-3 py-1.5 mt-1"
          onClick={() => setTimePresets(prev => [...prev, { label: '', startTime: '', endTime: '' }])}
        >
          <span className="icon icon-sm">add</span> プリセットを追加
        </button>

        {presetMessage?.type === 'error' && (
          <div className="mt-3 banner-error mb-0">{presetMessage.text}</div>
        )}

        <div className="mt-4">
          <button
            className="btn-primary max-w-[200px]"
            disabled={presetSaving}
            onClick={() => saveTimePresets(timePresets)}
          >
            {presetSaving ? '保存中...' : 'プリセットを保存'}
          </button>
        </div>
      </div>

      </fieldset>

      {blocker.state === 'blocked' && (
        <div className="modal-backdrop" onClick={() => blocker.reset()}>
          <div className="modal-card max-w-[360px]" onClick={(e) => e.stopPropagation()}>
            <h2 className="text-base font-bold mb-2">ページを離れますか？</h2>
            <p className="text-[0.9rem] text-ink-sub mb-4">未保存の変更が失われます。</p>
            <div className="flex gap-2">
              <button className="btn-secondary flex-1" onClick={() => blocker.reset()}>キャンセル</button>
              <button className="btn-danger flex-1" onClick={() => blocker.proceed()}>OK</button>
            </div>
          </div>
        </div>
      )}

      {cancelTarget && (
        <ConfirmDialog
          title="適用予定の取り消し"
          message={`${cancelTarget} の適用予定を取り消しますか？`}
          confirmLabel="取り消す"
          onClose={() => setCancelTarget(null)}
          onConfirm={execCancelScheduled}
        />
      )}

    </div>
  )
}
