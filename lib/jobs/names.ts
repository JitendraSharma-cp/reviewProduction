/** Job types and their keys, in one place so the code that schedules a job and the code that cancels it agree. */
export const SEND_JOB = "send_request";
export const sendJobKey = (requestId: string) => `send:${requestId}`;
export const ESCALATION_JOB = "escalation_alert";
export const escalationJobKey = (escalationId: string) => `escalation:${escalationId}`;
/** The automatic apology to a customer who wrote privately. */
export const REPLY_JOB = "customer_reply";
export const replyJobKey = (escalationId: string) => `reply:${escalationId}`;
/** "Your problem is resolved, please leave us a review." */
export const RESOLVED_JOB = "resolved_followup";
export const resolvedJobKey = (escalationId: string) => `resolved:${escalationId}`;
