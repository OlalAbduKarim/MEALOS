declare module 'jstat' {
  export interface JStatStatic {
    anovaftest(...groups: number[][]): number;
    ftest(f: number, df1: number, df2: number): number;
    ttest(value: number, array: number[], sides?: number): number;
    tscore(value: number, array: number[]): number;
    studentt: {
      cdf(x: number, dof: number): number;
      pdf(x: number, dof: number): number;
      inv(p: number, dof: number): number;
    };
    mean(arr: number[]): number;
    median(arr: number[]): number;
    stdev(arr: number[], flag?: boolean): number;
    variance(arr: number[], flag?: boolean): number;
    min(arr: number[]): number;
    max(arr: number[]): number;
    quartiles(arr: number[]): [number, number, number];
  }
  const jStat: JStatStatic;
  export { jStat };
  export default jStat;
}
