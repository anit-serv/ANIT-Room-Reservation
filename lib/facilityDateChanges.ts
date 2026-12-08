export function changedFacilityDates(before: string[], after: string[]): string[] {
  return [...before.filter((date) => !after.includes(date)), ...after.filter((date) => !before.includes(date))]
}
