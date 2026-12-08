export function activityWording(value: string, home: boolean) {
  return home ? value.replace(/報到|簽到/g, '回家').replace(/出席/g, '回家') : value;
}
