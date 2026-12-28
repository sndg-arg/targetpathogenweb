from django.contrib import messages
from django.contrib.auth import get_user_model
from django.shortcuts import redirect, render
from django.urls import reverse
from django.views import View

from tpweb.services.user_approval import reactivate_user, reject_signup, revoke_access
from tpweb.services.user_permissions import profile_presets, set_user_permissions
from tpweb.services.workspace import PUBLIC_WORKSPACE_USERNAME
from tpweb.views.mixins import PermissionLockedMixin

User = get_user_model()


class UserManagementView(PermissionLockedMixin, View):
    template_name = "users/manage.html"
    page_title = "Manage users"
    locked_message = "Only the site owner can manage user accounts."
    access_requestable = False
    # Sentinel posted by the role <select>'s "Admin" option (manage.html) --
    # not a TPUser.Role value, see the update_permissions branch below.
    ADMIN_ROLE_VALUE = "admin"

    def test_func(self):
        return self.request.user.is_superuser

    def get(self, request, *args, **kwargs):
        return render(request, self.template_name, self._context())

    def post(self, request, *args, **kwargs):
        action = request.POST.get("action") or "reactivate"
        user_id = request.POST.get("user_id")
        user = User.objects.filter(pk=user_id).exclude(username=PUBLIC_WORKSPACE_USERNAME).first()
        if user is None:
            messages.warning(request, "That account no longer exists.")
        elif action == "reject":
            username = user.get_username()
            if reject_signup(user):
                messages.success(request, f"Deleted {username}.")
            else:
                messages.error(request, "Only a deactivated account can be deleted here.")
        elif action == "decline_request":
            # Keeps the account and its role; only the request goes away.
            if user.wants_collaborator_access:
                user.wants_collaborator_access = False
                user.save(update_fields=["wants_collaborator_access"])
            messages.success(request, f"Declined the request from {user.get_username()}.")
        elif action == "revoke":
            if user.is_superuser:
                messages.error(request, "Can't revoke a superuser's access here.")
            else:
                revoke_access(user)
                messages.success(request, f"Revoked access for {user.get_username()}.")
        elif action == "update_permissions":
            if user.pk == request.user.pk:
                # Can't edit your own row here -- is_staff isn't a reliable
                # "this is the untouchable owner" signal (plenty of
                # ordinary accounts picked it up under the old approval
                # flow, before it stopped granting is_staff automatically),
                # so self-protection is the one rule that actually holds:
                # nobody can accidentally strip their own superuser access
                # from this screen. Any *other* superuser -- promoted Admin
                # or not -- is still editable below.
                messages.error(request, "You can't edit your own account here.")
            else:
                requested_role = request.POST.get("role")
                if requested_role == self.ADMIN_ROLE_VALUE:
                    # Not a TPUser.Role value -- Admin means is_superuser,
                    # which already bypasses every has_perm() check
                    # regardless of the role field, so there's no preset
                    # codename list to apply here.
                    user.is_superuser = True
                    update_fields = ["is_superuser"]
                    if user.wants_collaborator_access:
                        user.wants_collaborator_access = False
                        update_fields.append("wants_collaborator_access")
                    user.save(update_fields=update_fields)
                    messages.success(request, f"Granted admin access to {user.get_username()}.")
                    return redirect(reverse("tpwebapp:user_management"))

                presets_by_key = {preset["key"]: preset for preset in profile_presets()}
                if requested_role in presets_by_key:
                    set_user_permissions(user, presets_by_key[requested_role]["codenames"])
                    update_fields = []
                    if user.role != requested_role:
                        user.role = requested_role
                        update_fields.append("role")
                    # Picking a real role for a promoted (non-staff) Admin
                    # is a demotion -- take the is_superuser bypass away so
                    # the role's own codenames actually take effect.
                    if user.is_superuser:
                        user.is_superuser = False
                        update_fields.append("is_superuser")
                    # Submitting a role through this form is the resolution of
                    # the collaborator-access request either way -- granting a
                    # different role, or deliberately keeping Basic to reject
                    # the request -- so clear the flag regardless of which
                    # role was picked, or the "requested" chip has no way to
                    # go away short of promoting the user.
                    if user.wants_collaborator_access:
                        user.wants_collaborator_access = False
                        update_fields.append("wants_collaborator_access")
                    if update_fields:
                        user.save(update_fields=update_fields)
                    messages.success(request, f"Updated permissions for {user.get_username()}.")
                else:
                    messages.error(request, "Pick a valid role.")
        else:
            reactivate_user(user)
            messages.success(request, f"Reactivated {user.get_username()}.")
        return redirect(reverse("tpwebapp:user_management"))

    def _context(self):
        base_qs = User.objects.exclude(username=PUBLIC_WORKSPACE_USERNAME)
        active_users = list(base_qs.filter(is_active=True).order_by("-date_joined"))
        revoked_users = list(base_qs.filter(is_active=False).order_by("-date_joined"))
        # Open collaborator-access requests get their own section; the roster
        # lists everyone else, grouped by role with the owner first; revoked
        # accounts go last.
        access_requests = [
            u for u in active_users if u.wants_collaborator_access and not u.is_superuser
        ]
        roster = [u for u in active_users if u not in access_requests]
        groups = self._roster_groups(roster)
        # The page's filter chips: one per section/role group, with counts.
        filters = [{"key": "all", "label": "All", "count": len(active_users) + len(revoked_users)}]
        if access_requests:
            filters.append({"key": "requests", "label": "Requests", "count": len(access_requests)})
        filters += [
            {"key": g["key"], "label": g["label"], "count": len(g["users"])} for g in groups
        ]
        if revoked_users:
            filters.append({"key": "revoked", "label": "Revoked", "count": len(revoked_users)})
        return {
            "pending_users": revoked_users,
            "access_requests": access_requests,
            "approved_users": roster,
            "approved_groups": groups,
            "user_filters": filters,
            "profile_presets": profile_presets(),
            "admin_role_value": self.ADMIN_ROLE_VALUE,
            "collaborator_role_value": User.Role.GATES_COLLABORATOR,
        }

    def _roster_groups(self, users):
        """[{key, label, users}] in role order: admins (owner first), Gr-ADI
        collaborators, consumers, Basic. Empty groups are left out; each
        group keeps -date_joined order."""
        owner_pk = self.request.user.pk
        groups = [
            ("admins", "Admins", lambda u: u.is_superuser),
            (
                "collaborators",
                "Gr-ADI collaborators",
                lambda u: u.role == User.Role.GATES_COLLABORATOR,
            ),
            ("consumers", "Gr-ADI consumers", lambda u: u.role == User.Role.GATES_CONSUMER),
            ("basic", "Basic", lambda u: True),
        ]
        remaining = list(users)
        result = []
        for key, label, matches in groups:
            members = [u for u in remaining if matches(u)]
            remaining = [u for u in remaining if u not in members]
            members.sort(key=lambda u: u.pk != owner_pk)
            if members:
                result.append({"key": key, "label": label, "users": members})
        return result
