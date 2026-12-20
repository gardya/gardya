# Run by box/install.sh inside the Paperless container:
#   docker compose exec -T paperless bash -c '<secrets from the *_FILE variables>; python3 manage.py shell' < paperless-chat-ro.py > secrets/paperless_chat_ro
# Makes sure the administrator « admin » has the password of the box's secret file (Paperless does not read
# PAPERLESS_ADMIN_PASSWORD_FILE), creates (or finds) the read-only account Hearthold uses, and prints its API token
# on one marked line.
# The account has no usable password: it can only be used through its token.
import os

from django.contrib.auth.models import Permission, User
from rest_framework.authtoken.models import Token

admin, _ = User.objects.get_or_create(username="admin", defaults={"is_staff": True, "is_superuser": True})
admin.is_staff = admin.is_superuser = admin.is_active = True
admin.set_password(os.environ["BOX_ADMIN_PASSWORD"])
admin.save()

CODENAMES = ["view_document", "view_documenttype", "view_correspondent", "view_tag", "view_customfield", "view_uisettings"]

user, created = User.objects.get_or_create(username="chat-ro", defaults={"is_staff": False, "is_superuser": False})
if created:
    user.set_unusable_password()
    user.save()
# Exactly these rights, nothing more, even if someone changed them by hand.
user.user_permissions.set(Permission.objects.filter(codename__in=CODENAMES))
user.groups.clear()
token, _ = Token.objects.get_or_create(user=user)
print("HEARTHOLD_BOX_TOKEN " + token.key)  # install.sh keeps only this line, straight into the secret file
