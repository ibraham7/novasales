/**
 * The domain event written when a meeting is booked from the calendar. The automation engine starts rules on it
 * («تم حجز موعد»), most usefully a confirmation message to the customer. The payload uses the same names as the meeting
 * reminder (meeting_day, meeting_time, meeting_type, …) so one message template works for both. Pure.
 */
export const MEETING_BOOKED_EVENT = "calendar.meeting.booked";

export type BookedMeeting = {
  id: string;
  status: string;
  starts_at: string;
  contact_id?: string | null;
  lead_id?: string | null;
  opportunity_id?: string | null;
  owner_user_id?: string | null;
};

/** Weekday + date and the clock time of a moment in a time zone, the way the reminder words them. */
export function meetingWhen(startsAt: string | number | Date, timezone: string): { day: string; time: string } {
  const at = new Date(startsAt);
  return {
    day: new Intl.DateTimeFormat("ar", { timeZone: timezone, weekday: "long", day: "numeric", month: "long" }).format(at),
    time: new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at),
  };
}

/**
 * The event for a new meeting, or null when nobody could be written to (no customer, lead or ticket linked), the meeting is not
 * an open booking, or it has already started.
 */
export function bookedMeetingEvent(meeting: BookedMeeting, timezone: string, typeName: string | null, now: Date = new Date()) {
  if (meeting.status !== "booked" && meeting.status !== "confirmed") return null;
  if (!meeting.contact_id && !meeting.opportunity_id && !meeting.lead_id) return null;
  if (!(new Date(meeting.starts_at).getTime() > now.getTime())) return null;
  const when = meetingWhen(meeting.starts_at, timezone);
  return {
    type: MEETING_BOOKED_EVENT,
    aggregateType: "meeting",
    aggregateId: meeting.id,
    payload: {
      meeting_event: MEETING_BOOKED_EVENT,
      meeting_id: meeting.id,
      meeting_starts_at: new Date(meeting.starts_at).toISOString(),
      meeting_day: when.day,
      meeting_time: when.time,
      meeting_type: typeName ?? "",
      meeting_in: "",
      contact_id: meeting.contact_id ?? null,
      lead_id: meeting.lead_id ?? null,
      opportunity_id: meeting.opportunity_id ?? null,
      owner_user_id: meeting.owner_user_id ?? null,
    },
  };
}
