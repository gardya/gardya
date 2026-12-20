# Run by box/install.sh inside the Paperless container:
#   docker compose exec -T paperless bash -c '<secrets from the *_FILE variables>; python3 manage.py shell' < paperless-chat-ro.py
# Creates the administrator « admin » with the password of the box's secret file the first time (Paperless does not
# read PAPERLESS_ADMIN_PASSWORD_FILE), creates (or finds) the read-only account Hearthold uses, and prints the two API
# tokens on marked lines.
# The account has no usable password: it can only be used through its token.
import os

from django.contrib.auth.models import Permission, User
from rest_framework.authtoken.models import Token

admin, admin_created = User.objects.get_or_create(username="admin", defaults={"is_staff": True, "is_superuser": True})
if admin_created:  # only at creation: a password changed later in Paperless is left alone
    admin.set_password(os.environ["BOX_ADMIN_PASSWORD"])
    admin.save()
admin_token, admin_token_created = Token.objects.get_or_create(user=admin)

CODENAMES = ["view_document", "view_documenttype", "view_correspondent", "view_tag", "view_customfield", "view_uisettings"]

user, created = User.objects.get_or_create(username="chat-ro", defaults={"is_staff": False, "is_superuser": False})
if created:
    user.set_unusable_password()
    user.save()
# Exactly these rights, nothing more, even if someone changed them by hand.
user.user_permissions.set(Permission.objects.filter(codename__in=CODENAMES))
user.groups.clear()
token, _ = Token.objects.get_or_create(user=user)
print("HEARTHOLD_BOX_TOKEN " + token.key)
print("HEARTHOLD_BOX_ADMIN_TOKEN " + admin_token.key)  # used once by « hearthold box-wire »; install.sh then deletes the file
if admin_token_created:  # made for the box only: install.sh deletes it from Paperless too, after use
    print("HEARTHOLD_BOX_ADMIN_TOKEN_NEW 1")
