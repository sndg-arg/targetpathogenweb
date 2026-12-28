"""Signup -> instant activation -> optional role elevation pipeline: the
adapter activating new accounts immediately, the collaborator-access-request
notification, the owner-only admin action and in-app screen, and the allauth
login-blocking behavior for a revoked (inactive) account.
"""

from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core import mail
from django.test import TestCase, override_settings
from django.urls import reverse

from tpweb.adapters.AccountAdapters import SocialAccountAdapter
from tpweb.services.user_approval import (
    activate_new_signup,
    reactivate_user,
    reject_signup,
    request_collaborator_access,
    revoke_access,
)

User = get_user_model()


class UserApprovalServiceTests(TestCase):
    def test_activate_new_signup_activates_as_basic_with_no_email_by_default(self):
        new_user = User.objects.create_user(
            username="newbie", password="x", email="newbie@example.com"
        )

        with self.captureOnCommitCallbacks(execute=True):
            activate_new_signup(new_user)

        new_user.refresh_from_db()
        self.assertTrue(new_user.is_active)
        self.assertEqual(new_user.role, User.Role.BASIC)
        self.assertFalse(new_user.wants_collaborator_access)
        self.assertFalse(new_user.is_staff)
        self.assertEqual(len(mail.outbox), 0)

    def test_activate_new_signup_with_collaborator_request_notifies_superusers(self):
        owner = User.objects.create_user(
            username="owner",
            password="x",
            is_superuser=True,
            is_active=True,
            email="owner@example.com",
        )
        new_user = User.objects.create_user(
            username="newbie", password="x", email="newbie@example.com"
        )

        with self.captureOnCommitCallbacks(execute=True):
            activate_new_signup(new_user, wants_collaborator_access=True)

        new_user.refresh_from_db()
        self.assertTrue(new_user.is_active)
        self.assertTrue(new_user.wants_collaborator_access)
        self.assertEqual(len(mail.outbox), 1)
        self.assertIn(owner.email, mail.outbox[0].to)
        self.assertIn("newbie", mail.outbox[0].body)
        html_body, mimetype = mail.outbox[0].alternatives[0]
        self.assertEqual(mimetype, "text/html")
        self.assertIn("newbie@example.com", html_body)

    def test_activate_new_signup_with_collaborator_request_and_no_superusers_does_not_crash(self):
        new_user = User.objects.create_user(username="newbie2", password="x")

        with self.captureOnCommitCallbacks(execute=True):
            activate_new_signup(new_user, wants_collaborator_access=True)

        self.assertTrue(User.objects.get(pk=new_user.pk).is_active)
        self.assertEqual(len(mail.outbox), 0)

    def test_reactivate_user_activates_and_notifies_user_but_does_not_grant_staff(self):
        user = User.objects.create_user(
            username="pending", password="x", is_active=False, email="pending@example.com"
        )

        with self.captureOnCommitCallbacks(execute=True):
            reactivate_user(user)

        user.refresh_from_db()
        self.assertTrue(user.is_active)
        self.assertFalse(user.is_staff)
        self.assertEqual(len(mail.outbox), 1)
        self.assertIn("pending@example.com", mail.outbox[0].to)

    def test_notification_emails_greet_by_real_name_when_set(self):
        User.objects.create_user(
            username="owner2",
            password="x",
            is_superuser=True,
            is_active=True,
            email="o2@example.com",
        )
        new_user = User.objects.create_user(
            username="autouser123",
            password="x",
            name="Ana Gutson",
            email="ana@example.com",
            is_active=False,
        )

        with self.captureOnCommitCallbacks(execute=True):
            activate_new_signup(new_user, wants_collaborator_access=True)
        self.assertIn("Ana Gutson", mail.outbox[0].body)
        self.assertNotIn("autouser123", mail.outbox[0].body)
        mail.outbox.clear()

        revoke_access(new_user)
        with self.captureOnCommitCallbacks(execute=True):
            reactivate_user(new_user)
        self.assertIn("Ana Gutson", mail.outbox[0].body)
        self.assertNotIn("autouser123", mail.outbox[0].body)

    def test_reactivate_user_email_carries_a_styled_html_alternative(self):
        user = User.objects.create_user(
            username="html-approved",
            password="x",
            is_active=False,
            name="Grace Hopper",
            email="grace@example.com",
        )

        with self.captureOnCommitCallbacks(execute=True):
            reactivate_user(user)

        self.assertEqual(len(mail.outbox[0].alternatives), 1)
        html_body, mimetype = mail.outbox[0].alternatives[0]
        self.assertEqual(mimetype, "text/html")
        self.assertIn("Grace Hopper", html_body)
        self.assertIn("TARGET PATHOGEN", html_body)

    @override_settings(SITE_URL="https://targetpathogen.example.org")
    def test_reactivate_user_email_includes_a_login_link_when_site_url_is_set(self):
        user = User.objects.create_user(
            username="linked-approved", password="x", is_active=False, email="linked@example.com"
        )

        with self.captureOnCommitCallbacks(execute=True):
            reactivate_user(user)

        login_url = "https://targetpathogen.example.org" + reverse("account_login")
        self.assertIn(login_url, mail.outbox[0].body)
        html_body = mail.outbox[0].alternatives[0][0]
        self.assertIn(login_url, html_body)

    @override_settings(SITE_URL="")
    def test_reactivate_user_email_omits_login_link_when_site_url_is_unset(self):
        user = User.objects.create_user(
            username="unlinked-approved",
            password="x",
            is_active=False,
            email="unlinked@example.com",
        )

        with self.captureOnCommitCallbacks(execute=True):
            reactivate_user(user)

        self.assertNotIn("http", mail.outbox[0].body)

    def test_activate_new_signup_grants_the_baseline_permissions(self):
        user = User.objects.create_user(
            username="pending2", password="x", is_active=False, email="pending2@example.com"
        )

        with self.captureOnCommitCallbacks(execute=True):
            activate_new_signup(user)

        user.refresh_from_db()
        self.assertTrue(user.has_perm("tpweb.can_manage_formulas"))
        self.assertTrue(user.has_perm("tpweb.can_run_blast"))
        self.assertTrue(user.has_perm("tpweb.can_manage_custom_params"))
        self.assertTrue(user.has_perm("tpweb.can_use_agent_chat"))
        # A Basic self-serve signup gets none of the content-gating or
        # resource-consuming permissions -- those are Gates-role-only now,
        # granted manually from /users, same as the two always-individual
        # ones below.
        self.assertFalse(user.has_perm("tpweb.can_upload_genome"))
        self.assertFalse(user.has_perm("tpweb.can_view_restricted_genomes"))
        self.assertFalse(user.has_perm("tpweb.can_view_human_targets"))
        self.assertFalse(user.has_perm("tpweb.can_view_activity"))
        self.assertFalse(user.has_perm("tpweb.can_curated_import"))

    def test_reactivate_user_is_idempotent_no_duplicate_email(self):
        user = User.objects.create_user(
            username="already", password="x", is_active=True, is_staff=True, email="a@example.com"
        )

        with self.captureOnCommitCallbacks(execute=True):
            reactivate_user(user)

        self.assertEqual(len(mail.outbox), 0)

    def test_revoke_access_deactivates_a_regular_user_without_touching_is_staff(self):
        # is_staff is a manual-only Django-admin toggle now -- neither
        # granted nor revoked by any of this app-level access code.
        user = User.objects.create_user(
            username="onceapproved", password="x", is_active=True, is_staff=True
        )

        revoke_access(user)

        user.refresh_from_db()
        self.assertFalse(user.is_active)
        self.assertTrue(user.is_staff)

    def test_revoke_access_clears_granted_permissions(self):
        from django.contrib.auth.models import Permission

        user = User.objects.create_user(
            username="revoke-with-perms", password="x", is_active=True, is_staff=True
        )
        user.user_permissions.add(
            *Permission.objects.filter(content_type__app_label="tpweb", codename__startswith="can_")
        )

        revoke_access(user)

        user.refresh_from_db()
        self.assertEqual(user.user_permissions.count(), 0)

    def test_revoke_access_refuses_a_superuser(self):
        owner = User.objects.create_user(
            username="theowner", password="x", is_active=True, is_staff=True, is_superuser=True
        )

        revoke_access(owner)

        owner.refresh_from_db()
        self.assertTrue(owner.is_active)
        self.assertTrue(owner.is_staff)

    def test_reject_signup_deletes_an_inactive_account(self):
        pending = User.objects.create_user(username="unwanted", password="x", is_active=False)

        result = reject_signup(pending)

        self.assertTrue(result)
        self.assertFalse(User.objects.filter(pk=pending.pk).exists())

    def test_reject_signup_refuses_an_active_account(self):
        approved = User.objects.create_user(
            username="already-in", password="x", is_active=True, is_staff=True
        )

        result = reject_signup(approved)

        self.assertFalse(result)
        self.assertTrue(User.objects.filter(pk=approved.pk).exists())


class InactiveUserLoginTests(TestCase):
    def test_inactive_user_login_attempt_shows_account_inactive(self):
        User.objects.create_user(username="blocked", password="correct-pass", is_active=False)

        response = self.client.post(
            reverse("account_login"),
            {"login": "blocked", "password": "correct-pass"},
            follow=True,
        )

        self.assertContains(response, "Account inactive")


class SignupAdapterTests(TestCase):
    @override_settings(ACCOUNT_ALLOW_REGISTRATION=True)
    def test_signup_activates_immediately_as_basic(self):
        # No "username" field -- ACCOUNT_USERNAME_REQUIRED=False, allauth
        # generates one from the email instead. first_name/last_name are
        # required and get joined into TPUser.name.
        with self.captureOnCommitCallbacks(execute=True):
            self.client.post(
                reverse("account_signup"),
                {
                    "first_name": "Fresh",
                    "last_name": "Signup",
                    "email": "fresh@example.com",
                    "password1": "S0me-Strong-Pass!23",
                    "password2": "S0me-Strong-Pass!23",
                },
            )

        user = User.objects.get(email="fresh@example.com")
        self.assertTrue(user.is_active)
        self.assertEqual(user.role, User.Role.BASIC)
        self.assertFalse(user.wants_collaborator_access)
        self.assertFalse(user.is_staff)
        self.assertEqual(user.name, "Fresh Signup")
        self.assertEqual(len(mail.outbox), 0)

    @override_settings(
        ACCOUNT_ALLOW_REGISTRATION=True, TPW_BLOCKED_SIGNUP_DOMAINS=["formtests.info"]
    )
    def test_signup_from_a_blocked_domain_is_refused(self):
        response = self.client.post(
            reverse("account_signup"),
            {
                "first_name": "Wikylfrsjh",
                "last_name": "Kgwdjoeqxh",
                "email": "qwnmtypn@formtests.info",
                "password1": "S0me-Strong-Pass!23",
                "password2": "S0me-Strong-Pass!23",
            },
        )

        self.assertEqual(response.status_code, 200)
        self.assertContains(response, "not accepted")
        self.assertFalse(User.objects.filter(email="qwnmtypn@formtests.info").exists())

    @override_settings(TPW_BLOCKED_SIGNUP_DOMAINS=["formtests.info"])
    def test_blocked_domain_check_covers_subdomains_and_case(self):
        from tpweb.services.user_approval import is_blocked_signup_email

        self.assertTrue(is_blocked_signup_email("x@FormTests.info"))
        self.assertTrue(is_blocked_signup_email("x@mail.formtests.info"))
        self.assertFalse(is_blocked_signup_email("x@notformtests.info"))
        self.assertFalse(is_blocked_signup_email("x@gmail.com"))

    @override_settings(ACCOUNT_ALLOW_REGISTRATION=True)
    def test_the_institution_field_carries_the_required_mark(self):
        # Django calls the field optional (it only applies with the
        # checkbox ticked), so crispy would leave the one field a person
        # must fill looking optional next to every other one.
        response = self.client.get(reverse("account_signup"))

        self.assertContains(response, 'Institution<span class="asteriskField">*</span>')

    @override_settings(ACCOUNT_ALLOW_REGISTRATION=True)
    def test_signup_with_collaborator_checkbox_notifies_superusers(self):
        User.objects.create_user(
            username="notify-owner",
            password="x",
            is_superuser=True,
            is_active=True,
            email="notify-owner@example.com",
        )

        with self.captureOnCommitCallbacks(execute=True):
            self.client.post(
                reverse("account_signup"),
                {
                    "first_name": "Wants",
                    "last_name": "Access",
                    "email": "wants-access@example.com",
                    "wants_collaborator_access": "on",
                    "collaborator_institution": "FCEN, UBA",
                    "password1": "S0me-Strong-Pass!23",
                    "password2": "S0me-Strong-Pass!23",
                },
            )

        user = User.objects.get(email="wants-access@example.com")
        self.assertTrue(user.is_active)
        self.assertTrue(user.wants_collaborator_access)
        self.assertEqual(user.collaborator_institution, "FCEN, UBA")
        self.assertEqual(len(mail.outbox), 1)
        # The whole point of asking: the owner reads where they come from
        # in the notification instead of having to go look it up.
        self.assertIn("FCEN, UBA", mail.outbox[0].body)
        self.assertIn("FCEN, UBA", mail.outbox[0].alternatives[0][0])

    @override_settings(ACCOUNT_ALLOW_REGISTRATION=True)
    def test_signup_asking_for_a_role_without_an_institution_is_rejected(self):
        response = self.client.post(
            reverse("account_signup"),
            {
                "first_name": "No",
                "last_name": "Institution",
                "email": "no-institution@example.com",
                "wants_collaborator_access": "on",
                "password1": "S0me-Strong-Pass!23",
                "password2": "S0me-Strong-Pass!23",
            },
        )

        self.assertEqual(response.status_code, 200)
        self.assertFalse(User.objects.filter(email="no-institution@example.com").exists())
        self.assertIn("collaborator_institution", response.context["form"].errors)

    @override_settings(ACCOUNT_ALLOW_REGISTRATION=True)
    def test_an_institution_typed_without_asking_for_a_role_is_not_kept(self):
        with self.captureOnCommitCallbacks(execute=True):
            self.client.post(
                reverse("account_signup"),
                {
                    "first_name": "Just",
                    "last_name": "Basic",
                    "email": "just-basic@example.com",
                    "collaborator_institution": "Typed then unchecked",
                    "password1": "S0me-Strong-Pass!23",
                    "password2": "S0me-Strong-Pass!23",
                },
            )

        user = User.objects.get(email="just-basic@example.com")
        self.assertFalse(user.wants_collaborator_access)
        self.assertEqual(user.collaborator_institution, "")

    @override_settings(ACCOUNT_ALLOW_REGISTRATION=True)
    def test_signup_capitalizes_the_name_regardless_of_input_casing(self):
        with self.captureOnCommitCallbacks(execute=True):
            self.client.post(
                reverse("account_signup"),
                {
                    "first_name": "ana",
                    "last_name": "GUTSON",
                    "email": "casing@example.com",
                    "password1": "S0me-Strong-Pass!23",
                    "password2": "S0me-Strong-Pass!23",
                },
            )

        user = User.objects.get(email="casing@example.com")
        self.assertEqual(user.name, "Ana Gutson")


class SocialSignupAdapterTests(TestCase):
    def test_social_signup_activates_immediately_without_a_collaborator_request(self):
        # SOCIALACCOUNT_AUTO_SIGNUP is unset (defaults True), so the live
        # path for orcid/google today is DefaultSocialAccountAdapter.save_user()
        # with form=None -- there's no "solicitar acceso de colaborador"
        # checkbox in that path, so it always activates as a plain Basic
        # account.
        adapter = SocialAccountAdapter()
        user = User.objects.create_user(
            username="social-user", password="x", email="social@example.com", is_active=False
        )

        with patch(
            "allauth.socialaccount.adapter.DefaultSocialAccountAdapter.save_user",
            return_value=user,
        ):
            with self.captureOnCommitCallbacks(execute=True):
                result = adapter.save_user(request=None, sociallogin=None, form=None)

        result.refresh_from_db()
        self.assertTrue(result.is_active)
        self.assertFalse(result.wants_collaborator_access)


class UserManagementViewTests(TestCase):
    def test_anonymous_user_sees_the_locked_page_with_a_login_cta(self):
        response = self.client.get(reverse("tpwebapp:user_management"))

        self.assertEqual(response.status_code, 403)
        self.assertContains(response, "Manage users", status_code=403)
        self.assertContains(response, "Sign in", status_code=403)

    def test_staff_non_superuser_is_forbidden(self):
        staff_user = User.objects.create_user(username="mgmt-staff", password="x", is_staff=True)
        self.client.force_login(staff_user)

        response = self.client.get(reverse("tpwebapp:user_management"))

        self.assertEqual(response.status_code, 403)

    def test_superuser_can_view_and_sees_revoked_accounts(self):
        owner = User.objects.create_user(
            username="mgmt-owner", password="x", is_staff=True, is_superuser=True
        )
        User.objects.create_user(username="mgmt-revoked", password="x", is_active=False)
        self.client.force_login(owner)

        response = self.client.get(reverse("tpwebapp:user_management"))

        self.assertEqual(response.status_code, 200)
        self.assertContains(response, "mgmt-revoked")

    def test_approved_row_carries_its_current_role_for_the_edit_modal(self):
        owner = User.objects.create_user(
            username="mgmt-owner9", password="x", is_staff=True, is_superuser=True
        )
        User.objects.create_user(
            username="mgmt-approved4",
            password="x",
            is_active=True,
            is_staff=True,
            role=User.Role.GATES_CONSUMER,
        )
        self.client.force_login(owner)

        response = self.client.get(reverse("tpwebapp:user_management"))

        self.assertEqual(response.status_code, 200)
        self.assertContains(response, 'data-role="gates_consumer"')

    def test_page_offers_a_role_select_with_admin_and_a_revoke_confirmation_trigger(self):
        owner = User.objects.create_user(
            username="mgmt-owner11", password="x", is_staff=True, is_superuser=True
        )
        approved = User.objects.create_user(
            username="mgmt-approved5", password="x", is_active=True, is_staff=True
        )
        self.client.force_login(owner)

        response = self.client.get(reverse("tpwebapp:user_management"))

        self.assertEqual(response.status_code, 200)
        body = response.content.decode()
        self.assertIn('id="user-permissions-role-select"', body)
        self.assertIn("Gr-ADI collaborator", body)
        self.assertIn("Gr-ADI consumer", body)
        # There's no hand-picked permission list anymore, just the roles
        # (including Admin, which grants is_superuser -- see
        # UserManagementView.ADMIN_ROLE_VALUE).
        self.assertIn('<option value="admin">', body)
        self.assertNotIn("Custom", body)
        self.assertIn(f'data-role="{approved.role}"', body)
        # Revoke is a modal trigger now, not a form with a native confirm().
        self.assertIn("user-mgmt-revoke-trigger", body)
        self.assertIn(f'data-user-id="{approved.pk}"', body)
        self.assertNotIn("Revoke this user's access?", body)

    def test_promoted_admin_shows_an_admin_chip_and_a_still_editable_row(self):
        # A promoted Admin isn't the acting admin's own account -- the
        # roster should say so (not "Owner"), still offer Edit so they can
        # be moved to a real role, but not Revoke (revoke_access refuses
        # any superuser outright).
        owner = User.objects.create_user(
            username="mgmt-owner17", password="x", is_staff=True, is_superuser=True
        )
        promoted = User.objects.create_user(
            username="mgmt-promoted2", password="x", is_active=True, is_superuser=True
        )
        self.client.force_login(owner)

        response = self.client.get(reverse("tpwebapp:user_management"))

        self.assertEqual(response.status_code, 200)
        self.assertContains(response, ">Admin<")
        # Neither the acting admin's own row nor a promoted Admin's gets a
        # Revoke trigger -- revoke_access refuses any superuser outright.
        self.assertNotContains(response, "user-mgmt-revoke-trigger")
        self.assertContains(response, f'data-user-id="{promoted.pk}"')
        self.assertContains(response, 'data-role="admin"')

    def test_promoted_admin_with_legacy_staff_flag_still_shows_admin_not_owner(self):
        # Regression guard: an account approved under the old flow (which
        # granted is_staff to everyone) and later promoted to Admin from
        # /users must not be mistaken for the acting admin's own "Owner"
        # row just because it also happens to carry is_staff=True.
        owner = User.objects.create_user(
            username="mgmt-owner18", password="x", is_staff=True, is_superuser=True
        )
        User.objects.create_user(
            username="mgmt-legacy-staff-admin",
            password="x",
            is_active=True,
            is_staff=True,
            is_superuser=True,
        )
        self.client.force_login(owner)

        response = self.client.get(reverse("tpwebapp:user_management"))

        self.assertEqual(response.status_code, 200)
        body = response.content.decode()
        # Exactly one "Owner" row (the acting admin's own) and at least one
        # "Admin" row (the legacy-staff promoted account).
        self.assertEqual(body.count(">Owner<"), 1)
        self.assertIn(">Admin<", body)

    def test_access_requests_get_their_own_section_before_the_roster(self):
        owner = User.objects.create_user(
            username="mgmt-owner12", password="x", is_staff=True, is_superuser=True
        )
        requester = User.objects.create_user(
            username="mgmt-requester",
            password="x",
            is_active=True,
            wants_collaborator_access=True,
        )
        User.objects.create_user(username="mgmt-plain", password="x", is_active=True)
        self.client.force_login(owner)

        response = self.client.get(reverse("tpwebapp:user_management"))
        body = response.content.decode()

        self.assertEqual(list(response.context["access_requests"]), [requester])
        self.assertNotIn(requester, response.context["approved_users"])
        self.assertLess(body.index("Access requests"), body.index("mgmt-requester"))
        self.assertLess(body.index("mgmt-requester"), body.index("Approved users"))
        self.assertLess(body.index("Approved users"), body.index("mgmt-plain"))
        # Grant opens the role dialog with Gr-ADI collaborator preselected.
        self.assertIn('data-role="gates_collaborator"', body)

    def test_revoked_accounts_come_last_and_every_group_has_a_filter_chip(self):
        owner = User.objects.create_user(
            username="mgmt-owner20", password="x", is_staff=True, is_superuser=True
        )
        User.objects.create_user(username="mgmt-gone", password="x", is_active=False)
        User.objects.create_user(
            username="mgmt-asks", password="x", is_active=True, wants_collaborator_access=True
        )
        User.objects.create_user(
            username="mgmt-consumer", password="x", role=User.Role.GATES_CONSUMER
        )
        self.client.force_login(owner)

        response = self.client.get(reverse("tpwebapp:user_management"))
        body = response.content.decode()

        self.assertLess(body.index("Approved users"), body.index("Revoked accounts"))
        filters = {f["key"]: f["count"] for f in response.context["user_filters"]}
        self.assertEqual(
            filters, {"all": 4, "requests": 1, "admins": 1, "consumers": 1, "revoked": 1}
        )

    def test_post_decline_request_keeps_the_account_and_clears_the_request(self):
        owner = User.objects.create_user(
            username="mgmt-owner19", password="x", is_staff=True, is_superuser=True
        )
        requester = User.objects.create_user(
            username="mgmt-requester2",
            password="x",
            is_active=True,
            wants_collaborator_access=True,
        )
        self.client.force_login(owner)

        response = self.client.post(
            reverse("tpwebapp:user_management"),
            {"action": "decline_request", "user_id": requester.pk},
        )

        self.assertEqual(response.status_code, 302)
        requester.refresh_from_db()
        self.assertTrue(requester.is_active)
        self.assertFalse(requester.wants_collaborator_access)
        self.assertEqual(requester.role, User.Role.BASIC)

    def test_approved_users_are_grouped_admin_collaborator_consumer_basic(self):
        owner = User.objects.create_user(
            username="mgmt-owner13", password="x", is_staff=True, is_superuser=True
        )
        # Created oldest-to-newest in the reverse of the expected order, so
        # -date_joined alone would list them backwards.
        User.objects.create_user(
            username="mgmt-zz-basic", password="x", is_active=True, role=User.Role.BASIC
        )
        User.objects.create_user(
            username="mgmt-zz-consumer",
            password="x",
            is_active=True,
            role=User.Role.GATES_CONSUMER,
        )
        User.objects.create_user(
            username="mgmt-zz-collab",
            password="x",
            is_active=True,
            role=User.Role.GATES_COLLABORATOR,
        )
        self.client.force_login(owner)

        body = self.client.get(reverse("tpwebapp:user_management")).content.decode()

        positions = [
            body.index(name)
            for name in ["mgmt-owner13", "mgmt-zz-collab", "mgmt-zz-consumer", "mgmt-zz-basic"]
        ]
        self.assertEqual(positions, sorted(positions))

    def test_owner_is_listed_first_even_before_newer_admins(self):
        owner = User.objects.create_user(
            username="mgmt-owner14", password="x", is_staff=True, is_superuser=True
        )
        # Newer superuser: -date_joined alone would list it above the owner.
        User.objects.create_user(
            username="mgmt-zz-admin", password="x", is_active=True, is_superuser=True
        )
        self.client.force_login(owner)

        body = self.client.get(reverse("tpwebapp:user_management")).content.decode()

        # The "Owner" chip sits in the owner's own row.
        self.assertLess(body.index(">Owner<"), body.index("mgmt-zz-admin"))

    def test_superuser_row_has_no_edit_permissions_button(self):
        owner = User.objects.create_user(
            username="mgmt-owner10", password="x", is_staff=True, is_superuser=True
        )
        self.client.force_login(owner)

        response = self.client.get(reverse("tpwebapp:user_management"))

        self.assertEqual(response.status_code, 200)
        self.assertContains(response, "mgmt-owner10")
        self.assertNotContains(response, f'data-user-id="{owner.pk}"')

    def test_post_reactivate_activates_revoked_user_without_granting_staff(self):
        owner = User.objects.create_user(
            username="mgmt-owner2", password="x", is_staff=True, is_superuser=True
        )
        revoked = User.objects.create_user(
            username="mgmt-revoked2", password="x", is_active=False, email="p2@example.com"
        )
        self.client.force_login(owner)

        with self.captureOnCommitCallbacks(execute=True):
            response = self.client.post(
                reverse("tpwebapp:user_management"), {"user_id": revoked.pk}
            )

        self.assertEqual(response.status_code, 302)
        revoked.refresh_from_db()
        self.assertTrue(revoked.is_active)
        self.assertFalse(revoked.is_staff)

    def test_post_reject_deletes_revoked_user(self):
        owner = User.objects.create_user(
            username="mgmt-owner5", password="x", is_staff=True, is_superuser=True
        )
        revoked = User.objects.create_user(username="mgmt-revoked5", password="x", is_active=False)
        self.client.force_login(owner)

        response = self.client.post(
            reverse("tpwebapp:user_management"),
            {"user_id": revoked.pk, "action": "reject"},
        )

        self.assertEqual(response.status_code, 302)
        self.assertFalse(User.objects.filter(pk=revoked.pk).exists())

    def test_post_reject_refuses_an_active_user(self):
        owner = User.objects.create_user(
            username="mgmt-owner6", password="x", is_staff=True, is_superuser=True
        )
        approved = User.objects.create_user(
            username="mgmt-approved2", password="x", is_active=True, is_staff=True
        )
        self.client.force_login(owner)

        self.client.post(
            reverse("tpwebapp:user_management"),
            {"user_id": approved.pk, "action": "reject"},
        )

        self.assertTrue(User.objects.filter(pk=approved.pk).exists())

    def test_post_revoke_deactivates_approved_user_without_touching_is_staff(self):
        owner = User.objects.create_user(
            username="mgmt-owner3", password="x", is_staff=True, is_superuser=True
        )
        approved = User.objects.create_user(
            username="mgmt-approved", password="x", is_active=True, is_staff=True
        )
        self.client.force_login(owner)

        response = self.client.post(
            reverse("tpwebapp:user_management"),
            {"user_id": approved.pk, "action": "revoke"},
        )

        self.assertEqual(response.status_code, 302)
        approved.refresh_from_db()
        self.assertFalse(approved.is_active)
        self.assertTrue(approved.is_staff)

    def test_post_revoke_refuses_a_superuser(self):
        owner = User.objects.create_user(
            username="mgmt-owner4", password="x", is_staff=True, is_superuser=True
        )
        other_owner = User.objects.create_user(
            username="mgmt-other-owner",
            password="x",
            is_active=True,
            is_staff=True,
            is_superuser=True,
        )
        self.client.force_login(owner)

        self.client.post(
            reverse("tpwebapp:user_management"),
            {"user_id": other_owner.pk, "action": "revoke"},
        )

        other_owner.refresh_from_db()
        self.assertTrue(other_owner.is_active)

    def test_post_update_permissions_role_admin_grants_superuser_only(self):
        owner = User.objects.create_user(
            username="mgmt-owner7", password="x", is_staff=True, is_superuser=True
        )
        approved = User.objects.create_user(
            username="mgmt-approved3",
            password="x",
            is_active=True,
            wants_collaborator_access=True,
        )
        self.client.force_login(owner)

        response = self.client.post(
            reverse("tpwebapp:user_management"),
            {"user_id": approved.pk, "action": "update_permissions", "role": "admin"},
        )

        self.assertEqual(response.status_code, 302)
        approved.refresh_from_db()
        self.assertTrue(approved.is_superuser)
        self.assertFalse(approved.is_staff)
        self.assertFalse(approved.wants_collaborator_access)

    def test_post_update_permissions_downgrades_a_promoted_admin_to_a_real_role(self):
        # A promoted Admin (is_superuser but not is_staff) isn't the true
        # site owner -- picking a real role for them here must both apply
        # that role's codenames and take the is_superuser bypass away, or
        # the new role's restrictions would never actually take effect.
        owner = User.objects.create_user(
            username="mgmt-owner16", password="x", is_staff=True, is_superuser=True
        )
        promoted = User.objects.create_user(
            username="mgmt-promoted1", password="x", is_active=True, is_superuser=True
        )
        self.client.force_login(owner)

        response = self.client.post(
            reverse("tpwebapp:user_management"),
            {"user_id": promoted.pk, "action": "update_permissions", "role": "gates_consumer"},
        )

        self.assertEqual(response.status_code, 302)
        promoted.refresh_from_db()
        self.assertFalse(promoted.is_superuser)
        self.assertEqual(promoted.role, "gates_consumer")

    def test_post_update_permissions_rejects_an_unknown_role(self):
        owner = User.objects.create_user(
            username="mgmt-owner15", password="x", is_staff=True, is_superuser=True
        )
        approved = User.objects.create_user(username="mgmt-approved7", password="x", is_active=True)
        self.client.force_login(owner)

        self.client.post(
            reverse("tpwebapp:user_management"),
            {"user_id": approved.pk, "action": "update_permissions", "role": "custom"},
        )

        approved.refresh_from_db()
        self.assertFalse(approved.is_superuser)
        self.assertEqual(approved.role, "basic")

    def test_post_update_permissions_with_a_named_role_ignores_submitted_checkboxes(self):
        # The server re-derives a named role's codenames itself -- a
        # tampered/stale "permissions" list in the POST body must not be
        # able to desync a role from its real permission set.
        owner = User.objects.create_user(
            username="mgmt-owner14", password="x", is_staff=True, is_superuser=True
        )
        approved = User.objects.create_user(
            username="mgmt-approved6", password="x", is_active=True, is_staff=True
        )
        self.client.force_login(owner)

        self.client.post(
            reverse("tpwebapp:user_management"),
            {
                "user_id": approved.pk,
                "action": "update_permissions",
                "role": "gates_consumer",
                "permissions": ["can_upload_genome", "can_view_activity"],
            },
        )

        approved.refresh_from_db()
        self.assertEqual(approved.role, "gates_consumer")
        codenames = set(approved.user_permissions.values_list("codename", flat=True))
        self.assertEqual(
            codenames,
            {
                "can_manage_formulas",
                "can_run_blast",
                "can_manage_custom_params",
                "can_use_agent_chat",
                "can_view_restricted_genomes",
            },
        )

    def test_post_update_permissions_sets_role_and_clears_the_collaborator_request(self):
        owner = User.objects.create_user(
            username="mgmt-owner13", password="x", is_staff=True, is_superuser=True
        )
        requester = User.objects.create_user(
            username="mgmt-requester2",
            password="x",
            is_active=True,
            wants_collaborator_access=True,
        )
        self.client.force_login(owner)

        response = self.client.post(
            reverse("tpwebapp:user_management"),
            {
                "user_id": requester.pk,
                "action": "update_permissions",
                "role": "gates_collaborator",
                "permissions": [],
            },
        )

        self.assertEqual(response.status_code, 302)
        requester.refresh_from_db()
        self.assertEqual(requester.role, "gates_collaborator")
        self.assertFalse(requester.wants_collaborator_access)

    def test_post_update_permissions_refuses_to_edit_your_own_row(self):
        owner = User.objects.create_user(
            username="mgmt-owner8", password="x", is_staff=True, is_superuser=True
        )
        self.client.force_login(owner)

        self.client.post(
            reverse("tpwebapp:user_management"),
            {"user_id": owner.pk, "action": "update_permissions", "role": "gates_consumer"},
        )

        owner.refresh_from_db()
        self.assertTrue(owner.is_superuser)
        self.assertEqual(owner.role, User.Role.BASIC)

    def test_post_update_permissions_can_demote_another_superuser_even_with_legacy_staff(self):
        # is_staff isn't a reliable "protect this account" signal -- under
        # the old approval flow it was granted to every ordinary approved
        # user, so a superuser promoted from /users can easily also carry
        # is_staff=True from before. Only the acting admin's own row is
        # off-limits; any other superuser must stay editable.
        owner = User.objects.create_user(
            username="mgmt-owner8", password="x", is_staff=True, is_superuser=True
        )
        other_superuser = User.objects.create_user(
            username="mgmt-other-owner2",
            password="x",
            is_active=True,
            is_staff=True,
            is_superuser=True,
        )
        self.client.force_login(owner)

        self.client.post(
            reverse("tpwebapp:user_management"),
            {
                "user_id": other_superuser.pk,
                "action": "update_permissions",
                "role": "gates_consumer",
            },
        )

        other_superuser.refresh_from_db()
        self.assertFalse(other_superuser.is_superuser)
        self.assertEqual(other_superuser.role, "gates_consumer")


class ProfileViewTests(TestCase):
    def test_anonymous_user_sees_the_locked_page_with_a_login_cta(self):
        response = self.client.get(reverse("tpwebapp:profile"))

        self.assertEqual(response.status_code, 403)
        self.assertContains(response, "My profile", status_code=403)
        self.assertContains(response, "Sign in", status_code=403)

    def test_capability_list_reflects_actual_permissions_and_never_names_gated_features(self):
        from django.contrib.auth.models import Permission

        user = User.objects.create_user(
            username="profile-capabilities", password="x", role=User.Role.BASIC
        )
        user.user_permissions.add(
            Permission.objects.get(content_type__app_label="tpweb", codename="can_run_blast")
        )
        self.client.force_login(user)

        response = self.client.get(reverse("tpwebapp:profile"))
        body = response.content.decode()

        self.assertEqual(response.status_code, 200)
        self.assertIn("Basic", body)
        self.assertIn("Run BLAST searches", body)
        self.assertIn("Upload your own genomes", body)
        # Never revealed on this page regardless of role or permission
        # state -- mentioning them at all would tip off that these gated
        # features exist.
        self.assertNotIn("Human Targets", body)
        self.assertNotIn("restricted", body.lower())

    def test_logged_in_user_can_view_and_update_profile(self):
        user = User.objects.create_user(
            username="profile-user", password="x", name="Old Name", email="old@example.com"
        )
        self.client.force_login(user)

        response = self.client.get(reverse("tpwebapp:profile"))
        self.assertEqual(response.status_code, 200)

        response = self.client.post(
            reverse("tpwebapp:profile"),
            {"first_name": "New", "last_name": "Name", "email": "new@example.com"},
        )

        self.assertEqual(response.status_code, 302)
        user.refresh_from_db()
        self.assertEqual(user.name, "New Name")
        self.assertEqual(user.email, "new@example.com")

    def test_profile_update_capitalizes_the_name_regardless_of_input_casing(self):
        user = User.objects.create_user(username="casing-user", password="x")
        self.client.force_login(user)

        self.client.post(
            reverse("tpwebapp:profile"),
            {"first_name": "ana", "last_name": "GUTSON", "email": "casing2@example.com"},
        )

        user.refresh_from_db()
        self.assertEqual(user.name, "Ana Gutson")

    def test_cannot_take_another_users_email(self):
        User.objects.create_user(username="taken", password="x", email="taken@example.com")
        user = User.objects.create_user(username="wants-it", password="x", email="mine@example.com")
        self.client.force_login(user)

        response = self.client.post(
            reverse("tpwebapp:profile"),
            {"first_name": "First", "last_name": "Last", "email": "taken@example.com"},
        )

        self.assertEqual(response.status_code, 200)
        user.refresh_from_db()
        self.assertEqual(user.email, "mine@example.com")


class UserAdminReactivateActionTests(TestCase):
    def test_reactivate_selected_users_action(self):
        owner = User.objects.create_user(
            username="admin-owner", password="x", is_staff=True, is_superuser=True
        )
        revoked = User.objects.create_user(
            username="admin-revoked", password="x", is_active=False, email="ap@example.com"
        )
        self.client.force_login(owner)

        with self.captureOnCommitCallbacks(execute=True):
            response = self.client.post(
                reverse("admin:tpweb_tpuser_changelist"),
                {"action": "reactivate_selected_users", "_selected_action": [revoked.pk]},
                follow=True,
            )

        self.assertEqual(response.status_code, 200)
        revoked.refresh_from_db()
        self.assertTrue(revoked.is_active)
        self.assertFalse(revoked.is_staff)


class RequestAccessTests(TestCase):
    def setUp(self):
        self.owner = User.objects.create_user(
            username="owner",
            password="x",
            is_superuser=True,
            is_active=True,
            email="owner@example.com",
        )
        self.user = User.objects.create_user(
            username="reader", password="x", email="reader@example.com"
        )

    def test_request_flags_the_account_and_notifies_once(self):
        with self.captureOnCommitCallbacks(execute=True):
            self.assertTrue(request_collaborator_access(self.user, institution="Instituto Leloir"))
        with self.captureOnCommitCallbacks(execute=True):
            self.assertFalse(request_collaborator_access(self.user))

        self.user.refresh_from_db()
        self.assertTrue(self.user.wants_collaborator_access)
        self.assertEqual(self.user.collaborator_institution, "Instituto Leloir")
        self.assertEqual(len(mail.outbox), 1)
        self.assertIn("Request access button", mail.outbox[0].body)
        self.assertIn("Instituto Leloir", mail.outbox[0].body)

    def test_locked_page_points_at_the_profile_and_keeps_a_small_fallback(self):
        self.client.force_login(self.user)

        response = self.client.get(reverse("tpwebapp:genome_upload"))

        self.assertEqual(response.status_code, 403)
        # The form itself lives on the profile: a locked page says where to
        # ask rather than asking on the spot.
        self.assertContains(response, reverse("tpwebapp:profile"), status_code=403)
        self.assertNotContains(response, reverse("tpwebapp:request_access"), status_code=403)
        self.assertContains(response, "access-locked-fallback", status_code=403)

    def test_post_requests_access_and_redirects_back(self):
        self.client.force_login(self.user)
        upload_url = reverse("tpwebapp:genome_upload")

        with self.captureOnCommitCallbacks(execute=True):
            response = self.client.post(
                reverse("tpwebapp:request_access"),
                {"next": upload_url, "institution": "FCEN, UBA"},
            )

        self.assertRedirects(response, upload_url, fetch_redirect_response=False)
        self.user.refresh_from_db()
        self.assertTrue(self.user.wants_collaborator_access)
        self.assertEqual(self.user.collaborator_institution, "FCEN, UBA")

    def test_post_without_an_institution_files_nothing(self):
        self.client.force_login(self.user)
        upload_url = reverse("tpwebapp:genome_upload")

        with self.captureOnCommitCallbacks(execute=True):
            response = self.client.post(
                reverse("tpwebapp:request_access"), {"next": upload_url, "institution": "   "}
            )

        self.assertRedirects(response, upload_url, fetch_redirect_response=False)
        self.user.refresh_from_db()
        self.assertFalse(self.user.wants_collaborator_access)
        self.assertEqual(len(mail.outbox), 0)

    def test_post_ignores_an_external_next_url(self):
        self.client.force_login(self.user)

        response = self.client.post(
            reverse("tpwebapp:request_access"),
            {"next": "https://evil.example.com/", "institution": "FCEN, UBA"},
        )

        self.assertRedirects(response, reverse("tpwebapp:profile"), fetch_redirect_response=False)
