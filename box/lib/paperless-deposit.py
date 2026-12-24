# Run by « box devices add --deposit » inside the Paperless container, like paperless-chat-ro.py.
# Creates (or finds) the account « depot », which can add documents and follow its own imports, nothing else, and the
# workflow that takes its name off the papers it adds: with an owner, the read-only account could not see them.
# Prints two marked lines: the state of the workflow, and the token of the account.
from django.contrib.auth.models import Permission, User
from django.db import transaction
from documents.models import Workflow, WorkflowAction, WorkflowTrigger
from rest_framework.authtoken.models import Token

NAME = "Hearthold: papers added from a phone have no owner"
STARTED = WorkflowTrigger.WorkflowTriggerType.CONSUMPTION
REMOVAL = WorkflowAction.WorkflowActionType.REMOVAL

with transaction.atomic():
    user, created = User.objects.get_or_create(username="depot", defaults={"is_staff": False, "is_superuser": False})
    if created:
        user.set_unusable_password()
        user.save()
    elif user.is_staff or user.is_superuser or user.has_usable_password():
        raise SystemExit("HEARTHOLD_BOX_DEPOSIT_WORKFLOW account")  # somebody's own account: not ours to change
    # Exactly these rights: without « view_document », it cannot read even what it has just added.
    user.user_permissions.set(Permission.objects.filter(codename__in=["add_document", "view_paperlesstask"]))
    user.groups.clear()

    ours = Workflow.objects.filter(triggers__type=STARTED, actions__type=REMOVAL, actions__remove_owners=user)
    if ours.filter(enabled=True).exists():
        state = "ok"
    elif ours.exists() or Workflow.objects.filter(name=NAME).exists():
        state = "off"  # disabled or changed by hand: said, not undone
    else:
        trigger = WorkflowTrigger.objects.create(type=STARTED, sources=[str(WorkflowTrigger.DocumentSourceChoices.API_UPLOAD.value)])
        action = WorkflowAction.objects.create(type=REMOVAL)
        action.remove_owners.set([user])  # this owner only: the private papers of the others stay theirs
        flow = Workflow.objects.create(name=NAME, order=0, enabled=True)
        flow.triggers.set([trigger])
        flow.actions.set([action])
        state = "ok"

    token, _ = Token.objects.get_or_create(user=user)
print("HEARTHOLD_BOX_DEPOSIT_WORKFLOW " + state)
print("HEARTHOLD_BOX_TOKEN " + token.key)
