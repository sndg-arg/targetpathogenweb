from django.db import migrations

BOT_DOMAINS = ("formtests.info",)


def revoke_bot_signups(apps, schema_editor):
    """Same as user_approval.revoke_access: inactive, no individual
    permissions. They land in /users' Revoked accounts, to delete there."""
    TPUser = apps.get_model("tpweb", "TPUser")
    for user in TPUser.objects.filter(is_active=True, is_superuser=False):
        domain = (user.email or "").rpartition("@")[2].lower()
        if any(domain == d or domain.endswith("." + d) for d in BOT_DOMAINS):
            user.is_active = False
            user.wants_collaborator_access = False
            user.save(update_fields=["is_active", "wants_collaborator_access"])
            user.user_permissions.clear()


class Migration(migrations.Migration):
    dependencies = [
        ("tpweb", "0098_humanofftargethit"),
    ]

    operations = [
        migrations.RunPython(revoke_bot_signups, migrations.RunPython.noop),
    ]
