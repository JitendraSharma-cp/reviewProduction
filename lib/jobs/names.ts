/** Job types and their keys, in one place so the code that schedules a job and the code that cancels it agree. */
export const SEND_JOB = "send_request";
export const sendJobKey = (requestId: string) => `send:${requestId}`;
export const ESCALATION_JOB = "escalation_alert";
export const escalationJobKey = (escalationId: string) => `escalation:${escalationId}`;
