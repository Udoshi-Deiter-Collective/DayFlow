import type { Conversation } from '@dayflow/messenger';
import { type JSX, useId, useState } from 'react';
import { MaskedText } from '../../privacy/MaskedText';
import { ErrorLine, Field } from '../../ui/Field';
import {
  CurtainUp,
  Failure,
  MessageDialog,
  nameFor,
  type Person,
  useAttempt,
} from '../MessageDialog';
import { MessengerScreen, type ScreenAction } from '../MessengerScreen';
import {
  CANNOT_WRITE,
  cannotWrite,
  type GroupPerson,
  invitedMore,
  MOST_AT_ONCE,
  MOST_IN_GROUP,
  madeBy,
  makerHasLeft,
  type NameOf,
  nameProblem,
  peopleChosen,
  peopleIn,
} from './groupModel';

/** M5. Everything comes in as props. */

/** Said before anyone makes or fills a group (D-02). An invitation says it in its own words. */
const NamesAreSeen = (): JSX.Element => (
  <p>
    Everyone in the group sees the names of all the others, also of people they don’t know. Each
    person agrees before they join.
  </p>
);

function ChoosePeople({
  legend,
  people,
  chosen,
  problem,
  onChange,
}: {
  readonly legend: string;
  readonly people: readonly Person[];
  readonly chosen: ReadonlySet<string>;
  readonly problem: string | null;
  readonly onChange: (chosen: ReadonlySet<string>) => void;
}): JSX.Element {
  const id = useId();
  const toggle = (userId: string): void =>
    onChange(
      new Set(
        chosen.has(userId) ? [...chosen].filter((other) => other !== userId) : [...chosen, userId],
      ),
    );
  return (
    <fieldset className="df-msg-choices" aria-describedby={problem === null ? undefined : id}>
      <legend>{legend}</legend>
      {people.length === 0 ? <p className="df-msg-small">Nobody to add right now.</p> : null}
      {people.map(({ userId, name }) => (
        <label key={userId} className="df-msg-check">
          <input type="checkbox" checked={chosen.has(userId)} onChange={() => toggle(userId)} />
          <span>{name}</span>
        </label>
      ))}
      <ErrorLine id={id}>{problem}</ErrorLine>
    </fieldset>
  );
}

const problemWithChoice = (count: number, most: number): string | null => {
  if (count === 0) return 'Choose at least one person.';
  return count > most ? `Choose up to ${most} people.` : null;
};

export function NewGroupDialog({
  contacts,
  masked,
  onCreate,
  onClose,
}: {
  readonly contacts: readonly Person[];
  readonly masked: boolean;
  /** Opens the group and closes this dialog once it has worked. */
  readonly onCreate: (name: string, userIds: readonly string[]) => Promise<unknown>;
  readonly onClose: () => void;
}): JSX.Element {
  const [name, setName] = useState('');
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [isChecked, setIsChecked] = useState(false);
  const { isWorking, hasFailed, attempt } = useAttempt();
  const problemWithName = nameProblem(name, null);
  const choiceProblem = problemWithChoice(chosen.size, MOST_AT_ONCE);
  const submit = (): void => {
    setIsChecked(true);
    if (problemWithName !== null || choiceProblem !== null) return;
    void attempt(() => onCreate(name.trim(), [...chosen]));
  };
  return (
    <MessageDialog onClose={onClose} closeOnBackdrop={false}>
      {masked ? (
        <CurtainUp heading="New group" onClose={onClose} />
      ) : (
        <MessengerScreen
          heading="New group"
          isForm
          status={isWorking ? 'Making the group…' : peopleChosen(chosen.size)}
          actions={[
            { label: 'Make group', style: 'primary', isBusy: isWorking, onPress: submit },
            { label: 'Cancel', isBusy: isWorking, onPress: onClose },
          ]}
        >
          <Field
            label="Name of the group"
            hint="Only people in the group can read it."
            error={isChecked ? problemWithName : null}
            autoComplete="off"
            value={name}
            onChange={setName}
          />
          <ChoosePeople
            legend="Add people from your contacts (up to 10 now, more later)"
            people={contacts}
            chosen={chosen}
            problem={isChecked ? choiceProblem : null}
            onChange={setChosen}
          />
          <NamesAreSeen />
          <Failure isShown={hasFailed}>
            This group can’t be made with these people right now. Nobody was invited.
          </Failure>
        </MessengerScreen>
      )}
    </MessageDialog>
  );
}

export function GroupInvitationDialog({
  inviterName,
  myName,
  masked,
  onJoin,
  onDecline,
  onClose,
}: {
  readonly inviterName: string;
  /** My name for messages. Null: not known right now. */
  readonly myName: string | null;
  readonly masked: boolean;
  /** Both close this dialog once they have worked. */
  readonly onJoin: () => Promise<unknown>;
  readonly onDecline: () => Promise<unknown>;
  readonly onClose: () => void;
}): JSX.Element {
  const [isJoining, setIsJoining] = useState(false);
  const { isWorking, hasFailed, attempt } = useAttempt();
  const answer = (act: () => Promise<unknown>, joins: boolean): void => {
    setIsJoining(joins);
    void attempt(act);
  };
  return (
    <MessageDialog onClose={onClose}>
      <MessengerScreen
        heading={
          masked ? 'Someone invites you to a group' : `${inviterName} invites you to a group`
        }
        status={isWorking && isJoining ? 'Joining…' : ''}
        actions={[
          {
            label: 'Join',
            style: 'primary',
            isBusy: isWorking,
            onPress: () => answer(onJoin, true),
          },
          { label: 'Decline', isBusy: isWorking, onPress: () => answer(onDecline, false) },
        ]}
      >
        <p>
          You’ll see the name of the group and who is in it after you join. The others will see your
          name
          {myName === null ? ' for messages' : null}
          {myName === null || masked ? null : `, “${myName}”`}.
        </p>
        <p>You can leave at any time.</p>
        <Failure isShown={hasFailed}>
          {isJoining ? 'You can’t join this group right now.' : undefined}
        </Failure>
      </MessengerScreen>
    </MessageDialog>
  );
}

export interface GroupDetailsProps {
  readonly chat: Conversation;
  /** Its name, or one made from the names of its people. */
  readonly title: string;
  readonly me: string;
  readonly nameOf: NameOf;
  /** Accepted contacts. Null while they are not known. */
  readonly contacts: readonly Person[] | null;
  readonly masked: boolean;
  readonly onInvite: (userId: string) => Promise<unknown>;
  /** Everybody in the group may: the chat says who it was. */
  readonly onRename: (name: string) => Promise<unknown>;
  readonly onRemove: (userId: string) => Promise<unknown>;
  readonly onWrite: (userId: string) => void;
  /** Whether there is a message to report. */
  readonly canReport: (userId: string) => boolean;
  readonly onReport: (userId: string) => void;
  readonly onBlock: (userId: string) => void;
  readonly onLeave: () => void;
  readonly onClose: () => void;
}

type DetailsView =
  | { readonly kind: 'details' | 'add' | 'rename' }
  | { readonly kind: 'person'; readonly userId: string };

export function GroupDetailsDialog(props: GroupDetailsProps): JSX.Element {
  const [view, setView] = useState<DetailsView>({ kind: 'details' });
  const { chat, me, nameOf, contacts, onClose } = props;
  const contactIds = new Set((contacts ?? []).map(({ userId }) => userId));
  const people = peopleIn(chat, me, nameOf, contactIds);
  const back = (): void => setView({ kind: 'details' });
  const person =
    view.kind === 'person' ? people.others.find((p) => p.userId === view.userId) : undefined;
  return (
    <MessageDialog onClose={onClose} closeOnBackdrop={view.kind === 'details'}>
      {view.kind === 'rename' ? (
        <Rename key="rename" {...props} onBack={back} />
      ) : view.kind === 'add' ? (
        <AddPeople
          key="add"
          {...props}
          candidates={(contacts ?? []).filter(({ userId }) => !chat.memberIds.includes(userId))}
          onBack={back}
        />
      ) : person !== undefined ? (
        <PersonInGroup
          key={person.userId}
          {...props}
          person={person}
          canRemove={people.isMadeByMe}
          onBack={back}
        />
      ) : (
        <Details key="details" {...props} people={people} onView={setView} />
      )}
    </MessageDialog>
  );
}

const noteOn = ({ isContact, isInvited }: GroupPerson): string | null =>
  isInvited ? 'Invited' : isContact ? null : 'Not a contact';

function Details({
  chat,
  title,
  me,
  contacts,
  masked,
  people,
  onView,
  onLeave,
}: GroupDetailsProps & {
  readonly people: ReturnType<typeof peopleIn>;
  readonly onView: (view: DetailsView) => void;
}): JSX.Element {
  const contactIds = contacts === null ? null : new Set(contacts.map(({ userId }) => userId));
  const canAdd = contacts !== null && people.count < MOST_IN_GROUP;
  return (
    <MessengerScreen
      heading={masked ? 'This group' : title}
      actions={[
        ...(canAdd ? [{ label: 'Add people', onPress: () => onView({ kind: 'add' }) }] : []),
        { label: 'Rename', onPress: () => onView({ kind: 'rename' }) },
        { label: 'Leave group', style: 'danger', onPress: onLeave },
      ]}
    >
      <p className="df-msg-small">{madeBy(masked ? { ...people, makerName: null } : people)}</p>
      {cannotWrite(chat, me, contactIds) ? <p>{CANNOT_WRITE}</p> : null}
      <ul className="df-msg-rows" aria-label="People in this group">
        <li className="df-msg-row">
          <span>You</span>
        </li>
        {people.others.map((person) => {
          const note = contacts === null && !person.isInvited ? null : noteOn(person);
          return (
            <li key={person.userId} className="df-msg-row">
              <span>
                <MaskedText text={person.name ?? 'Someone'} masked={masked} />
                {note === null ? null : <small> · {note}</small>}
              </span>
              <button
                type="button"
                className="df-auth-btn df-auth-btn--soft"
                aria-label={`More about ${nameFor(person.name ?? 'someone', masked)}`}
                onClick={() => onView({ kind: 'person', userId: person.userId })}
              >
                …
              </button>
            </li>
          );
        })}
        {people.unnamedInvited === 0 ? null : (
          <li className="df-msg-row">
            <span>{invitedMore(people.unnamedInvited)}</span>
          </li>
        )}
      </ul>
      {people.hasMakerLeft ? <p>{makerHasLeft(masked ? null : people.makerName)}</p> : null}
    </MessengerScreen>
  );
}

/** What "…" opens. A screen and not a menu, so that it works the same on a phone. */
function PersonInGroup({
  person,
  canRemove,
  masked,
  canReport,
  onWrite,
  onReport,
  onBlock,
  onRemove,
  onBack,
}: GroupDetailsProps & {
  readonly person: GroupPerson;
  readonly canRemove: boolean;
  readonly onBack: () => void;
}): JSX.Element {
  const { userId, name, isContact } = person;
  const { isWorking, hasFailed, attempt } = useAttempt();
  const remove = async (): Promise<void> => {
    if (await attempt(() => onRemove(userId))) onBack();
  };
  const all: readonly (ScreenAction | null)[] = [
    { label: 'Back', style: 'primary', onPress: onBack },
    isContact ? { label: 'Write', onPress: () => onWrite(userId) } : null,
    canReport(userId) ? { label: 'Report', onPress: () => onReport(userId) } : null,
    { label: 'Block', onPress: () => onBlock(userId) },
    canRemove
      ? { label: 'Remove from group', style: 'danger', onPress: () => void remove() }
      : null,
  ];
  return (
    <MessengerScreen
      heading={masked ? 'This person' : (name ?? 'Someone')}
      actions={all.flatMap((a) => (a === null ? [] : [{ ...a, isBusy: isWorking }]))}
    >
      {noteOn(person) === null ? null : <p className="df-msg-small">{noteOn(person)}</p>}
      <Failure isShown={hasFailed} />
    </MessengerScreen>
  );
}

function Rename({
  chat,
  masked,
  onRename,
  onBack,
}: GroupDetailsProps & { readonly onBack: () => void }): JSX.Element {
  const [name, setName] = useState(chat.name ?? '');
  const [isChecked, setIsChecked] = useState(false);
  const { isWorking, hasFailed, attempt } = useAttempt();
  const problem = nameProblem(name, chat.name);
  const save = async (): Promise<void> => {
    setIsChecked(true);
    if (problem === null && (await attempt(() => onRename(name.trim())))) onBack();
  };
  if (masked) return <CurtainUp heading="Rename group" onClose={onBack} />;
  return (
    <MessengerScreen
      heading="Rename group"
      isForm
      status={isWorking ? 'Saving the name…' : ''}
      actions={[
        { label: 'Save name', style: 'primary', isBusy: isWorking, onPress: () => void save() },
        { label: 'Back', isBusy: isWorking, onPress: onBack },
      ]}
    >
      <Field
        label="Name of the group"
        hint="Only people in the group can read it. The chat shows that you changed it."
        error={isChecked ? problem : null}
        autoComplete="off"
        value={name}
        onChange={setName}
      />
      <Failure isShown={hasFailed}>The name wasn’t changed. Try again later.</Failure>
    </MessengerScreen>
  );
}

function AddPeople({
  chat,
  candidates,
  masked,
  onInvite,
  onBack,
}: GroupDetailsProps & {
  readonly candidates: readonly Person[];
  readonly onBack: () => void;
}): JSX.Element {
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [isChecked, setIsChecked] = useState(false);
  const [isWorking, setIsWorking] = useState(false);
  const [refused, setRefused] = useState<readonly Person[]>([]);
  // Whoever has just been invited is no candidate any more.
  const open = new Set(candidates.map(({ userId }) => userId).filter((id) => chosen.has(id)));
  const most = Math.min(MOST_AT_ONCE, MOST_IN_GROUP - chat.memberIds.length);
  const problem = problemWithChoice(open.size, most);
  const add = async (): Promise<void> => {
    setIsChecked(true);
    if (problem !== null) return;
    setIsWorking(true);
    setRefused([]);
    const failed: Person[] = [];
    // One after the other: the server allows only a few at a time.
    for (const person of candidates.filter(({ userId }) => open.has(userId))) {
      const hasWorked = await onInvite(person.userId).then(
        (result) => result !== false,
        () => false,
      );
      if (!hasWorked) failed.push(person);
    }
    if (failed.length === 0) return onBack();
    setChosen(new Set());
    setIsChecked(false);
    setRefused(failed);
    setIsWorking(false);
  };
  if (masked) return <CurtainUp heading="Add people" onClose={onBack} />;
  return (
    <MessengerScreen
      heading="Add people"
      isForm
      status={isWorking ? 'Inviting…' : peopleChosen(open.size)}
      actions={[
        { label: 'Add people', style: 'primary', isBusy: isWorking, onPress: () => void add() },
        { label: 'Back', isBusy: isWorking, onPress: onBack },
      ]}
    >
      <ChoosePeople
        legend="From your contacts"
        people={candidates}
        chosen={open}
        problem={isChecked ? problem : null}
        onChange={setChosen}
      />
      <NamesAreSeen />
      {refused.map(({ userId, name }) => (
        <Failure key={userId} isShown>
          {name} can’t be added right now.
        </Failure>
      ))}
    </MessengerScreen>
  );
}
