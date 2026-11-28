import { test } from "node:test";
import assert from "node:assert/strict";
import { MEETING_BOOKED_EVENT, bookedMeetingEvent, meetingWhen } from "../src/modules/calendar/booked-event.ts";
import { reminderMeeting } from "../src/modules/workflow/send/meeting-guard.ts";

const now = new Date("2026-11-29T10:00:00Z");
const meeting = (extra: any = {}) => ({ id: "m1", status: "booked", starts_at: "2026-11-29T12:00:00Z", contact_id: "c1", lead_id: null, opportunity_id: "o1", owner_user_id: "u1", ...extra });

test("a booked meeting makes an event with the same names the reminder uses; the time is in the given zone", () => {
  const e = bookedMeetingEvent(meeting(), "Europe/Istanbul", "عرض توضيحي", now)!;
  assert.equal(e.type, MEETING_BOOKED_EVENT);
  assert.equal(e.aggregateId, "m1");
  assert.equal(e.payload.meeting_time, "15:00");
  assert.equal(e.payload.meeting_type, "عرض توضيحي");
  assert.deepEqual([e.payload.contact_id, e.payload.opportunity_id, e.payload.owner_user_id], ["c1", "o1", "u1"]);
  assert.equal(meetingWhen("2026-11-29T12:00:00Z", "UTC").time, "12:00");
});

test("no event when nobody could be written to, when the meeting is not an open booking, or when it already started", () => {
  assert.equal(bookedMeetingEvent(meeting({ contact_id: null, opportunity_id: null }), "UTC", null, now), null);
  assert.equal(bookedMeetingEvent(meeting({ status: "cancelled" }), "UTC", null, now), null);
  assert.equal(bookedMeetingEvent(meeting({ starts_at: "2026-11-29T09:00:00Z" }), "UTC", null, now), null);
  assert.ok(bookedMeetingEvent(meeting({ contact_id: null, opportunity_id: null, lead_id: "l1" }), "UTC", null, now));
});

test("the send-time guard recognizes the booking message as a meeting message", () => {
  const e = bookedMeetingEvent(meeting(), "UTC", null, now)!;
  assert.deepEqual(reminderMeeting(e.payload), { id: "m1", startsAt: "2026-11-29T12:00:00.000Z" });
  assert.equal(reminderMeeting({ meeting_id: "m1", meeting_starts_at: "x" }), null);
});
