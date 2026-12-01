/**
 * Ready-made workflows, one click each. A recipe is only a starting point: it is created SWITCHED OFF, the person
 * reads it, changes the words, and switches it on. Customer messages still need the organization's automatic
 * sending switched on (send settings), and staff alerts their own switch. Pure data.
 */
import { linkWorkflowSteps } from "./definition.ts";

export type RecipeStep = Record<string, any>;
export type Recipe = {
  id: string;
  title: string;
  description: string;
  category: "تجربة" | "عملاء جدد" | "متابعة" | "عروض الأسعار" | "إغلاق الصفقة" | "تنبيهات الفريق";
  /** What it sends: «خدمة» replies to people who wrote to us; «ترويج» only to those who agreed; «داخلي» goes to staff only. */
  audience: "خدمة" | "ترويج" | "داخلي";
  trigger: { type: "event"; config: Record<string, any> };
  steps: RecipeStep[];
};

const step = (id: string, label: string, action: string, config: Record<string, unknown>): RecipeStep => ({ id, type: "action", label, action, config });
const wait = (id: string, label: string, minutes: number): RecipeStep => ({ id, type: "delay", label, duration_minutes: minutes });

/** The recipes added in later steps are appended here. */
export const BASE_RECIPES: Recipe[] = [
  {
    id: "starter-task-on-stage",
    title: "تجربة: مهمة عند تغيّر المرحلة",
    description: "عند انتقال أي تذكرة لمرحلة جديدة تُنشأ مهمة «راجع التذكرة». لا ترسل شيئاً لأحد، فهي مناسبة لتجربة الأتمتة بأمان.",
    category: "تجربة",
    audience: "داخلي",
    trigger: { type: "event", config: { event: "crm.opportunity.stage_changed" } },
    steps: [step("task", "إنشاء مهمة مراجعة", "crm.task.create", { title: "راجع التذكرة بعد تغيّر المرحلة", priority: "normal" })],
  },
  {
    id: "alert-assignee-on-assign",
    title: "تنبيه المندوب عند إسناد تذكرة له",
    description: "عند إسناد تذكرة لمندوب يصله تنبيه فيه اسم العميل. تنبيهات الفريق مطفأة حتى تُفعَّل من «إعدادات الإرسال».",
    category: "تنبيهات الفريق",
    audience: "داخلي",
    trigger: { type: "event", config: { event: "crm.opportunity.assigned" } },
    steps: [step("alert", "تنبيه المندوب", "notify.staff", { to: "assignee", title: "تذكرة جديدة لك: {name}", body: "المصدر: {source} · المرحلة: {stage}" })],
  },
];

const msg = (id: string, label: string, body: string, extra: Record<string, unknown> = {}): RecipeStep =>
  step(id, label, "message.whatsapp", { kind: "service", account: "ticket", body, ...extra });
const alertStep = (id: string, to: string, title: string, body: string): RecipeStep => step(id, "تنبيه الفريق", "notify.staff", { to, title, body });
const DAY_MIN = 1440;

/** Sales recipes. Every one is created switched off; wording is a starting point for the team to edit. */
export const SALES_RECIPES: Recipe[] = [
  {
    id: "welcome-new-ticket",
    title: "ترحيب بالعميل الجديد",
    description: "عند فتح تذكرة جديدة يصل العميل ترحيب قصير باسمه، مرة واحدة فقط لكل عميل خلال سنة (حتى لو فُتحت له عدة تذاكر). يُرسل فقط لمن راسلنا من قبل.",
    category: "عملاء جدد",
    audience: "خدمة",
    trigger: { type: "event", config: { event: "crm.opportunity.created" } },
    steps: [msg("welcome", "رسالة الترحيب", "{أهلاً|مرحباً} {first_name}، شكراً لتواصلك مع {org}. معك {assignee} وسأساعدك بكل سرور.", { once_per_contact_days: 365 })],
  },
  {
    id: "no-reply-followups",
    title: "متابعة العميل الذي لم يردّ (ساعة، يوم، 3 أيام، 7 أيام)",
    description: "إذا لم يردّ العميل على آخر رسالة منّا بعد ساعة تُرسل متابعة، ثم بعد يوم، ثم 3 أيام، ثم 7 أيام. تتوقف كلها فور ردّ العميل أو انتقال التذكرة لمرحلة أخرى.",
    category: "متابعة",
    audience: "خدمة",
    trigger: { type: "event", config: { event: "time.no_reply", after_minutes: 60, stop_on: ["customer_reply", "stage_change"] } },
    steps: [
      msg("f1", "متابعة بعد ساعة", "{أهلاً|مرحباً} {first_name}، حبيت أتأكد أن رسالتي وصلتك. هل عندك أي سؤال؟"),
      wait("w1", "انتظار حتى اليوم التالي", DAY_MIN - 60),
      msg("f2", "متابعة بعد يوم", "{first_name}، ما زلت جاهزاً لمساعدتك. هل تحب أن نكمل؟"),
      wait("w2", "انتظار يومين", 2 * DAY_MIN),
      msg("f3", "متابعة بعد 3 أيام", "{أهلاً|مرحباً} {first_name}، أتابع معك بخصوص طلبك. أخبرني متى يناسبك."),
      wait("w3", "انتظار 4 أيام", 4 * DAY_MIN),
      msg("f4", "متابعة بعد 7 أيام", "{first_name}، هذه آخر متابعة مني. إن احتجت أي شيء لاحقاً راسلني في أي وقت."),
    ],
  },
  {
    id: "after-quote-followup",
    title: "متابعة بعد إرسال عرض السعر",
    description: "عندما تنتقل التذكرة لمرحلة «عرض سعر» تُرسل متابعة بعد يوم، وتتوقف إن ردّ العميل. غيّر اسم المرحلة في المشغّل ليطابق مرحلتك.",
    category: "عروض الأسعار",
    audience: "خدمة",
    trigger: { type: "event", config: { event: "crm.opportunity.stage_changed", match: { to_stage_name: "عرض سعر" }, stop_on: ["customer_reply", "stage_change"] } },
    steps: [wait("w", "انتظار يوم", DAY_MIN), msg("q", "متابعة العرض", "{أهلاً|مرحباً} {first_name}، هل اطّلعت على عرض السعر؟ يسعدني الإجابة عن أي سؤال.")],
  },
  {
    id: "thanks-on-win",
    title: "شكر العميل عند إتمام الصفقة",
    description: "عند انتقال التذكرة لمرحلة الفوز يصل العميل شكر. غيّر اسم المرحلة في المشغّل ليطابق مرحلتك.",
    category: "إغلاق الصفقة",
    audience: "خدمة",
    trigger: { type: "event", config: { event: "crm.opportunity.stage_changed", match: { to_stage_name: "تم الفوز" } } },
    steps: [msg("thanks", "رسالة الشكر", "شكراً لثقتك {first_name} 🙏 يسعدنا خدمتك في {org}، ونحن بجانبك دائماً.")],
  },
  {
    id: "recontact-lost",
    title: "إعادة التواصل مع العميل المفقود بعد 30 يوماً",
    description: "بعد 30 يوماً من انتقال التذكرة للمهمل يُرسل عرض عودة. رسالة ترويجية: لا تُرسل إلا لمن وافق على الترويج، وتحمل جملة إيقاف تلقائياً. غيّر اسم المرحلة ليطابق مرحلتك.",
    category: "إغلاق الصفقة",
    audience: "ترويج",
    trigger: { type: "event", config: { event: "crm.opportunity.stage_changed", match: { to_stage_name: "مهمل" }, stop_on: ["customer_reply"] } },
    steps: [wait("w", "انتظار 30 يوماً", 30 * DAY_MIN), msg("back", "رسالة العودة", "{أهلاً|مرحباً} {first_name}، عندنا جديد في {org} قد يناسبك. هل تحب أن أخبرك به؟", { kind: "promo" })],
  },
  {
    id: "review-request",
    title: "طلب تقييم بعد إتمام الصفقة",
    description: "بعد 3 أيام من الفوز يُطلب من العميل تقييم تجربته. غيّر اسم المرحلة في المشغّل، وضع رابط التقييم في الرسالة.",
    category: "إغلاق الصفقة",
    audience: "خدمة",
    trigger: { type: "event", config: { event: "crm.opportunity.stage_changed", match: { to_stage_name: "تم الفوز" } } },
    steps: [wait("w", "انتظار 3 أيام", 3 * DAY_MIN), msg("review", "طلب التقييم", "{first_name}، رأيك يهمنا في {org}. هل تشاركنا تقييم تجربتك؟ (ضع الرابط هنا)")],
  },
  {
    id: "meeting-booked-confirmation",
    title: "تأكيد حجز الموعد للعميل",
    description: "لحظة حجز موعد من التقويم يصل العميل رسالة تؤكد الموعد (اليوم والساعة واسم المندوب). لا تُرسل لموعد أُلغي أو تغيّر وقته قبل خروجها، ولا لمن لم يراسلنا من قبل. استعملها مع تذكير الموعد قبل ساعة.",
    category: "متابعة",
    audience: "خدمة",
    trigger: { type: "event", config: { event: "calendar.meeting.booked" } },
    steps: [msg("confirm", "تأكيد الموعد", "{أهلاً|مرحباً} {first_name}، تم حجز موعدك: {meeting_day} الساعة {meeting_time} مع {assignee}. إن احتجت تغيير الموعد أخبرني.")],
  },
  {
    id: "meeting-reminder-day",
    title: "تذكير العميل بالموعد قبل يوم",
    description: "قبل الموعد بيوم يصل العميل تذكير فيه اليوم والساعة. وإذا حُجز الموعد بعد وقت التذكير (مثلاً قبل بساعتين) يصل التذكير فوراً مع الوقت المتبقي. لا يُرسل لموعد أُلغي أو تغيّر وقته. المدة قابلة للتغيير من المشغّل، وتقدر تنسخ القاعدة لإضافة تذكيرات أخرى بأي مدة. لا تُرسل إلا لمن راسلنا من قبل.",
    category: "متابعة",
    audience: "خدمة",
    trigger: { type: "event", config: { event: "time.meeting_reminder", after_minutes: DAY_MIN, late_booking: "send_now" } },
    steps: [msg("remind", "تذكير الموعد", "{أهلاً|مرحباً} {first_name}، {meeting_late_note} تذكير بموعدنا {meeting_in}: {meeting_day} الساعة {meeting_time} مع {assignee}. إن احتجت تغيير الموعد أخبرني.")],
  },
  {
    id: "meeting-reminder-hour",
    title: "تذكير العميل بالموعد قبل ساعة",
    description: "قبل الموعد بساعة يصل العميل تذكير قصير. المدة قابلة للتغيير (15 دقيقة، ساعتين…) وتقدر تنسخ القاعدة لإضافة تذكيرات أخرى. وإذا حُجز الموعد بعد وقت التذكير يصل التذكير فوراً ولو بقي دقائق، مع توضيح الوقت المتبقي. لا يُرسل لموعد أُلغي أو تغيّر وقته، ولا لمن لم يراسلنا من قبل.",
    category: "متابعة",
    audience: "خدمة",
    trigger: { type: "event", config: { event: "time.meeting_reminder", after_minutes: 60, late_booking: "send_now" } },
    steps: [msg("remind", "تذكير الموعد", "{first_name}، {meeting_late_note} موعدنا {meeting_in} اليوم الساعة {meeting_time}. بانتظارك.")],
  },
  {
    id: "alert-unassigned",
    title: "تنبيه المدير: تذكرة بلا مندوب",
    description: "إذا بقيت تذكرة بلا مندوب 30 دقيقة يصل المدراء تنبيه. تنبيه داخلي فقط ويتطلب تفعيل «تنبيهات الفريق».",
    category: "تنبيهات الفريق",
    audience: "داخلي",
    trigger: { type: "event", config: { event: "time.unassigned", after_minutes: 30 } },
    steps: [alertStep("a", "managers", "تذكرة بلا مندوب: {name}", "المصدر: {source} · المرحلة: {stage}")],
  },
  {
    id: "alert-stale",
    title: "تنبيه المندوب: تذكرة راكدة",
    description: "إذا لم يحدث أي نشاط على التذكرة 3 أيام يصل المندوب تنبيه. داخلي فقط.",
    category: "تنبيهات الفريق",
    audience: "داخلي",
    trigger: { type: "event", config: { event: "time.stale", after_minutes: 3 * DAY_MIN } },
    steps: [alertStep("a", "assignee", "تذكرة راكدة: {name}", "لا نشاط منذ 3 أيام · المرحلة: {stage}")],
  },
  {
    id: "alert-followup-due",
    title: "تنبيه المندوب: متابعة متأخرة",
    description: "عند تأخر مهمة متابعة يصل صاحبها تنبيه. داخلي فقط.",
    category: "تنبيهات الفريق",
    audience: "داخلي",
    trigger: { type: "event", config: { event: "time.task_overdue", after_minutes: 0 } },
    steps: [alertStep("a", "assignee", "متابعة متأخرة", "عندك مهمة تجاوزت موعدها. راجع مهامك.")],
  },
  {
    id: "morning-digest",
    title: "ملخص الصباح لكل مندوب",
    description: "كل صباح (9:00 بتوقيت المؤسسة) يصل كل مندوب عنده مهام اليوم أو متأخرة ملخص بعددها. داخلي فقط.",
    category: "تنبيهات الفريق",
    audience: "داخلي",
    trigger: { type: "event", config: { event: "time.daily_digest", hour: 9 } },
    steps: [alertStep("a", "assignee", "ملخص يومك", "مهام اليوم: {due_today} · متأخرة: {overdue}")],
  },
  {
    id: "alert-channel-disconnected",
    title: "تنبيه: انقطع حساب واتساب",
    description: "إذا بقي حساب واتساب غير متصل 10 دقائق يصل المدراء تنبيه. داخلي فقط.",
    category: "تنبيهات الفريق",
    audience: "داخلي",
    trigger: { type: "event", config: { event: "time.channel_disconnected", after_minutes: 10 } },
    steps: [alertStep("a", "managers", "انقطع واتساب: {account}", "الحساب غير متصل. افتح صفحة القنوات وأعد الربط.")],
  },
];

export const RECIPES: Recipe[] = [...BASE_RECIPES, ...SALES_RECIPES];

/** The workflow definition a recipe creates (steps chained one after the other). */
export function recipeDefinition(recipe: Recipe) {
  return { version: 1, engine: "v1", metadata: { recipe: recipe.id, createdAt: new Date().toISOString() }, steps: linkWorkflowSteps(recipe.steps) };
}
export { wait as recipeWait, step as recipeStep };

type RecipeWorkflowRow = { id: string; name?: string | null; is_active: boolean; definition?: any; updated_at?: string | null };

/** The recipe a workflow was made from (the recipe id stored in its definition). */
export const workflowRecipeId = (w: RecipeWorkflowRow): string | null => (typeof w.definition?.metadata?.recipe === "string" ? w.definition.metadata.recipe : null);

/** For the recipes page: none yet, made but switched off, or made and on. */
export function recipeStatus(recipeId: string, workflows: RecipeWorkflowRow[]): { state: "none" | "off" | "on"; workflowId: string | null } {
  const mine = workflows.filter((w) => workflowRecipeId(w) === recipeId);
  const on = mine.find((w) => w.is_active);
  if (on) return { state: "on", workflowId: on.id };
  const off = mine[0];
  return off ? { state: "off", workflowId: off.id } : { state: "none", workflowId: null };
}

/**
 * Recipes that are NOT switched on for an organization automatically: the ones that look at old tickets (so switching them on
 * contacts or alerts about a whole backlog at once) or only add noise. They stay available in the recipes page to add by hand.
 */
export const NOT_DEFAULT_RECIPES = new Set([
  "no-reply-followups", "recontact-lost", "after-quote-followup", "alert-stale", "alert-followup-due", "alert-unassigned", "morning-digest", "review-request", "starter-task-on-stage",
]);

/** What switching everything on means for one organization: create the recipes it lacks, switch on one copy of those that are off. */
export function planDefaultWorkflows(recipes: Recipe[], workflows: RecipeWorkflowRow[]): { create: Recipe[]; activate: string[] } {
  const create: Recipe[] = [];
  const activate: string[] = [];
  for (const r of recipes) {
    if (NOT_DEFAULT_RECIPES.has(r.id)) continue;
    const s = recipeStatus(r.id, workflows);
    if (s.state === "none") create.push(r);
    else if (s.state === "off" && s.workflowId) activate.push(s.workflowId);
  }
  return { create, activate };
}
