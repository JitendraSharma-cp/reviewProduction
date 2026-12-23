/** Job types and their keys, in one place so the code that schedules a job and the code that cancels it agree. */
export const SEND_JOB = "send_request";
export const sendJobKey = (requestId: string) => `send:${requestId}`;
export const sendKeyFor = (requestId: string, attempt: number) => `req:${requestId}:${attempt}`;
