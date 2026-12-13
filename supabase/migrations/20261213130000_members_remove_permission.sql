-- الصلاحية members:remove يطلبها الكود (حذف عضو من المؤسسة) لكنها لم تُضف يوماً لجدول الصلاحيات ولا لأي دور،
-- فكان حذف عضو يفشل «Forbidden: missing permission members:remove» حتى لمالك المؤسسة. آمن لإعادة التشغيل.
insert into public.rbac_permissions (key, description)
values ('members:remove', 'حذف الأعضاء')
on conflict (key) do nothing;

-- المالك والمشرف العام، في كل المؤسسات الموجودة. (مشرف القسم والمندوب لا.)
insert into public.rbac_role_permissions (role_id, permission_key)
select r.id, 'members:remove'
from public.rbac_roles r
where r.key in ('owner', 'supervisor')
on conflict do nothing;
