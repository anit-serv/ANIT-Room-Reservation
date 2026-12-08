type WeekdayChange = { effectiveFrom: string; availableDays: number[] }

export function facilityDateSelection(
  currentDays: number[],
  scheduledChanges: WeekdayChange[],
  draft: WeekdayChange | null,
  editingDate: string | null,
  extraDates: string[],
  excludedDates: string[],
) {
  const changes = draft
    ? [...scheduledChanges.filter((change) => change.effectiveFrom !== editingDate), draft]
        .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))
    : [...scheduledChanges].reverse()

  function isRegularBookingDay(date: string) {
    const days = changes.find((change) => change.effectiveFrom <= date)?.availableDays ?? currentDays
    return days.includes(new Date(`${date}T00:00:00Z`).getUTCDay())
  }

  return {
    isExtraDateDisabled: (date: string) => excludedDates.includes(date) || isRegularBookingDay(date),
    isExcludedDateDisabled: (date: string) => extraDates.includes(date) || !isRegularBookingDay(date),
  }
}
