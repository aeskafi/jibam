declare module 'jalaali-js' {
  interface JalaaliDate {
    jy: number;
    jm: number;
    jd: number;
  }
  interface GregorianDate {
    gy: number;
    gm: number;
    gd: number;
  }
  const jalaali: {
    toJalaali(gy: number, gm: number, gd: number): JalaaliDate;
    toJalaali(date: Date): JalaaliDate;
    toGregorian(jy: number, jm: number, jd: number): GregorianDate;
    isValidJalaaliDate(jy: number, jm: number, jd: number): boolean;
    jalaaliMonthLength(jy: number, jm: number): number;
  };
  export default jalaali;
}
