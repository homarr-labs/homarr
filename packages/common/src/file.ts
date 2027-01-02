export const createJsonFile = (data: unknown, fileName: string) =>
  new File([JSON.stringify(data, null, 2)], fileName, { type: "application/json" });
