type DateLists = { extraDates: string[]; excludedDates: string[] }

export function hasDateListChanges(current: DateLists | null, draft: DateLists): boolean {
  if (!current) return false
  return (['extraDates', 'excludedDates'] as const).some((key) =>
    current[key].length !== draft[key].length || draft[key].some((date) => !current[key].includes(date)))
}

export default function FacilityDateMirrorOption({ target, checked, onChange, disabled }: {
  target: string
  checked: boolean
  onChange: (checked: boolean) => void
  disabled: boolean
}) {
  return (
    <label className="admin-card flex items-start gap-2 cursor-pointer">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)}
        disabled={disabled} className="mt-1" />
      <span>
        今回の追加日・除外日の変更を{target}にも反映する
        <span className="block text-sm text-ink-sub">
          この保存で変更した日付だけを反映します。相手側の曜日設定ですでに同じ扱いになる日は、日付リストへの登録を省きます。
        </span>
      </span>
    </label>
  )
}
