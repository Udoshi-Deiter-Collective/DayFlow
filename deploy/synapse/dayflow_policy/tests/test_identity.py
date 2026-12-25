# SPDX-License-Identifier: AGPL-3.0-only
"""The guard around the upload of identity keys, with stand-ins for Synapse's handler and store."""

import asyncio
import json
import unittest
from collections.abc import Callable
from pathlib import Path
from types import SimpleNamespace
from typing import Any

from synapse.handlers.e2e_keys import E2eKeysHandler
from synapse.module_api.errors import ConfigError, SynapseError
from synapse.storage.databases.main import DataStore
from synapse.util.clock import Clock
from synapse.util.duration import Duration
from twisted.internet import defer, task

from dayflow_policy.identity import CLOSED_MAX, READ_SECONDS, guard_identity, public_key
from dayflow_policy.tests.records import TABLES, Records

ANN, BEN = "@a:localhost", "@b:localhost"
FOLDER = Path(__file__).resolve().parents[2] / "contract"
CONTRACT = {entry["action"]: entry for entry in json.loads((FOLDER / "policy-requests.json").read_text())}
ANSWERS = json.loads((FOLDER / "policy-answers.json").read_text())
OLD = CONTRACT["replace_identity"]["masterKey"].replace("A", "B")
NEW = CONTRACT["replace_identity"]["masterKey"]
PARTS = {"master_key": "master", "self_signing_key": "self_signing", "user_signing_key": "user_signing"}
YES, NO = ANSWERS["replace_identity"], {"allow": False}
RECORDED = ANSWERS["identity_outcome"]


def key(public: str, usage: str = "master") -> dict[str, Any]:
    return {"user_id": ANN, "usage": [usage], "keys": {f"ed25519:{public}": public}}


def other(letter: str) -> str:
    return letter * 43


def identity(master: str, self_signing: str = "s", user_signing: str = "u") -> dict[str, Any]:
    return {
        "master_key": key(master),
        "self_signing_key": key(other(self_signing), "self_signing"),
        "user_signing_key": key(other(user_signing), "user_signing"),
    }


class Store:
    def __init__(self) -> None:
        self.keys: dict[tuple[str, str], Any] = {}
        self.error: BaseException | None = None

    def put(self, user_id: str, body: dict[str, Any]) -> None:
        self.keys = {**self.keys, **{(user_id, PARTS[name]): part for name, part in body.items()}}

    async def get_e2e_cross_signing_key(
        self, user_id: str, key_type: str, from_user_id: str | None = None
    ) -> Any:
        if self.error:
            raise self.error
        return self.keys.get((user_id, key_type))


class Handler:
    """Stores like Synapse's handler does, and counts what reaches it."""

    def __init__(self, store: Store) -> None:
        self.store = store
        self.uploads: list[tuple[str, Any]] = []
        self.before_upload: Callable[[], Any] | None = None
        self.upload_error: BaseException | None = None
        self.stores_before_error = False
        self.set_up: Any = None

    async def check_cross_signing_setup(self, user_id: str) -> Any:
        if self.set_up is not None:
            return self.set_up
        return (user_id, "master") in self.store.keys, False

    async def has_different_keys(self, user_id: str, body: Any) -> bool:
        return True

    async def upload_signing_keys_for_user(self, user_id: str, keys: Any) -> Any:
        self.uploads.append((user_id, keys))
        if self.before_upload:
            await self.before_upload()
        if self.upload_error and not self.stores_before_error:
            raise self.upload_error
        self.store.put(user_id, keys)
        if self.upload_error:
            raise self.upload_error
        return {}


class Relay:
    def __init__(self) -> None:
        self.questions: list[dict[str, Any]] = []
        self.allow: Any = NO
        self.recorded: Any = RECORDED

    async def ask(self, body: dict[str, Any]) -> Any:
        self.questions.append(body)
        reply = self.allow if body["action"] == "replace_identity" else self.recorded
        if callable(reply):
            reply = reply()
        if isinstance(reply, defer.Deferred):
            return await reply
        if isinstance(reply, BaseException):
            raise reply
        return reply

    def of(self, action: str) -> list[dict[str, Any]]:
        return [body for body in self.questions if body["action"] == action]


class GuardTestCase(unittest.TestCase):
    def setUp(self) -> None:
        self.reactor = task.Clock()
        self.clock = Clock(self.reactor, server_name="localhost")  # type: ignore[arg-type]
        self.store = Store()
        self.handler = Handler(self.store)
        self.relay = Relay()
        self.records = Records()
        self.addCleanup(self.records.close)
        self.api = self.api_with(self.handler, self.store)
        guard_identity(self.api, self.relay.ask)

    def api_with(self, handler: Any, store: Any, records: Records | None = None) -> Any:
        records = records or self.records
        try:
            store.db_pool = records.pool
        except AttributeError:
            pass  # a store that Synapse would not have either
        async def sleep(seconds: float) -> None:
            await self.clock.sleep(Duration(seconds=seconds))

        def in_background(desc: str, func: Any, *args: Any) -> Any:
            return defer.ensureDeferred(func(*args))

        hs = SimpleNamespace(
            get_e2e_keys_handler=lambda: handler,
            get_datastores=lambda: SimpleNamespace(main=store),
            get_clock=lambda: self.clock,
        )
        return SimpleNamespace(
            _hs=hs,
            sleep=sleep,
            run_as_background_process=in_background,
            run_db_interaction=records.run_db_interaction,
        )

    def start(self, body: Any, user_id: str = ANN) -> "defer.Deferred[Any]":
        return defer.ensureDeferred(self.handler.upload_signing_keys_for_user(user_id, body))

    def upload(self, body: Any, user_id: str = ANN) -> Any:
        """The answer, or the exception. It must be there already."""
        results: list[Any] = []
        self.start(body, user_id).addBoth(results.append)
        self.assertEqual(len(results), 1, "no answer yet")
        return getattr(results[0], "value", results[0])

    def assert_refused(self, answer: Any) -> None:
        self.assertIsInstance(answer, SynapseError)
        self.assertEqual((answer.code, answer.errcode), (403, "M_FORBIDDEN"))
        self.assertEqual(answer.msg, "The identity keys cannot be replaced.")

    def master(self, user_id: str = ANN) -> str | None:
        return public_key(self.store.keys.get((user_id, "master")))


class FirstSetupTest(GuardTestCase):
    def test_a_first_upload_needs_no_question(self) -> None:
        self.assertEqual(self.upload(identity(NEW)), {})
        self.assertEqual(self.master(), NEW)
        self.assertEqual(self.relay.questions, [])

    def test_the_same_keys_again_need_no_question_and_store_nothing(self) -> None:
        self.store.put(ANN, identity(OLD))
        for body in (identity(OLD), {"master_key": key(OLD)}, {}):
            self.assertEqual(self.upload(body), {})
        self.assertEqual((self.relay.questions, self.handler.uploads), ([], []))

    def test_synapse_is_told_that_nothing_is_set_up_so_it_asks_for_no_password(self) -> None:
        self.store.put(ANN, identity(OLD))
        results: list[Any] = []
        defer.ensureDeferred(self.handler.check_cross_signing_setup(ANN)).addBoth(results.append)
        self.assertEqual(results, [(False, False)])

    def test_two_first_setups_at_once_cannot_replace_each_other(self) -> None:
        gate: defer.Deferred[None] = defer.Deferred()
        self.handler.before_upload = lambda: gate
        first, second = self.start(identity(OLD)), self.start(identity(NEW))
        self.handler.before_upload = None
        gate.callback(None)
        self.reactor.advance(0)  # Synapse's lock lets the next one in on a new turn
        self.assertEqual(first.result, {})
        results: list[Any] = []
        second.addBoth(results.append)
        self.assert_refused(results[0].value)
        self.assertEqual(self.master(), OLD)
        self.assertEqual(self.relay.of("replace_identity")[0]["masterKey"], NEW)


class ReplaceTest(GuardTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.store.put(ANN, identity(OLD))

    def test_the_question_matches_the_shared_contract_and_a_yes_replaces(self) -> None:
        self.relay.allow = YES
        self.assertEqual(self.upload(identity(NEW)), {})
        self.assertEqual(self.master(), NEW)
        asked = {**CONTRACT["replace_identity"], "userId": ANN, "masterKey": NEW}
        told = {**CONTRACT["identity_outcome"], "userId": ANN, "masterKey": NEW}
        self.assertEqual(told["outcome"], "replaced")
        self.assertEqual(self.relay.questions, [asked, told])

    def test_every_answer_but_a_clear_yes_refuses_with_the_same_text(self) -> None:
        silent: defer.Deferred[Any] = defer.Deferred()
        answers: tuple[Any, ...] = (
            *(NO, {}, None, [YES], "yes", {"allow": "true"}, {"allow": 1}),
            *(RuntimeError("x"), defer.CancelledError(), asyncio.CancelledError(), silent),
        )
        for number, reply in enumerate(answers):
            with self.subTest(reply=repr(reply)):
                self.setUp()
                self.store.put(ANN, identity(OLD))
                self.relay.allow = reply
                new = other(chr(ord("C") + number))
                attempt = self.start(identity(new))
                if reply is silent:
                    silent.errback(defer.TimeoutError())  # what the 2 seconds of `_ask` give
                results: list[Any] = []
                attempt.addBoth(results.append)
                self.assert_refused(results[0].value)
                self.assertEqual(self.master(), OLD)
                self.assertEqual(self.handler.uploads, [])
                self.assertEqual(self.relay.questions[-1]["outcome"], "refused")
                self.assertEqual(self.relay.questions[-1]["masterKey"], new)

    def test_another_part_under_the_old_master_key_is_asked_with_that_key(self) -> None:
        for body in (
            {"self_signing_key": key(other("x"), "self_signing")},
            {"master_key": key(OLD), "user_signing_key": key(other("y"), "user_signing")},
        ):
            with self.subTest(body=sorted(body)):
                self.setUp()
                self.assert_refused(self.upload(body))
                self.assertEqual(self.relay.of("replace_identity")[0]["masterKey"], OLD)
                self.assertEqual(self.handler.uploads, [])

    def test_a_master_key_of_another_form_is_refused_without_a_question(self) -> None:
        for bad in ({}, {"keys": {}}, {"keys": {"ed25519:x": "x"}}, "text", None, [1]):
            with self.subTest(bad=bad):
                self.assert_refused(self.upload({"master_key": bad}))
        self.assert_refused(self.upload("no object"))
        self.assertEqual((self.relay.questions, self.handler.uploads), ([], []))

    def test_an_identity_that_cannot_be_read_never_counts_as_none(self) -> None:
        cases: dict[str, Callable[[], None]] = {
            "store error": lambda: setattr(self.store, "error", RuntimeError("down")),
            "cancelled": lambda: setattr(self.store, "error", asyncio.CancelledError()),
            "answer of another form": lambda: setattr(self.handler, "set_up", [True, False]),
            "no boolean": lambda: setattr(self.handler, "set_up", (None, False)),
            "sources disagree": lambda: setattr(self.handler, "set_up", (False, False)),
            "stored key of another form": lambda: self.store.put(ANN, {"master_key": {"keys": 1}}),
            "a part without a master key": lambda: self.store.keys.pop((ANN, "master")),
        }
        for name, damage in cases.items():
            with self.subTest(name=name):
                self.setUp()
                self.relay.allow = YES
                damage()
                self.assert_refused(self.upload(identity(NEW)))
                self.assertEqual((self.relay.questions, self.handler.uploads), ([], []))

    def test_a_refused_key_is_refused_again_at_once_without_a_question(self) -> None:
        self.relay.allow = defer.TimeoutError()
        self.assert_refused(self.upload(identity(NEW)))
        self.relay.allow = YES  # the relay's late yes, or a new permission for the same key
        self.assert_refused(self.upload(identity(NEW)))
        self.assertEqual(len(self.relay.of("replace_identity")), 1)
        self.assertEqual(self.master(), OLD)
        # Ten minutes later the permission has ended, and the key may be asked about again.
        self.reactor.advance(601)
        self.assertEqual(self.upload(identity(NEW)), {})

    def test_refused_is_reported_until_recorded_and_no_longer_than_ten_minutes(self) -> None:
        self.relay.recorded = RuntimeError("down")
        self.assert_refused(self.upload(identity(NEW)))
        self.reactor.advance(1)
        self.reactor.advance(2)
        self.assertEqual(len(self.relay.of("identity_outcome")), 3)
        self.relay.recorded = {"recorded": False}  # no permission is tied to it yet
        self.reactor.advance(4)
        self.relay.recorded = RECORDED
        self.reactor.advance(8)
        told = self.relay.of("identity_outcome")
        self.assertEqual(len(told), 5)
        self.assertEqual({body["outcome"] for body in told}, {"refused"})
        self.reactor.advance(3600)
        self.assertEqual(len(self.relay.of("identity_outcome")), 5)

        self.relay.recorded = {"recorded": "true"}
        self.assert_refused(self.upload(identity(other("Q"))))
        self.reactor.pump([1] * 700)
        late = [body for body in self.relay.of("identity_outcome") if body["masterKey"] == other("Q")]
        self.assertGreater(len(late), 10)
        self.assertLess(len(late), 40)
        self.reactor.advance(3600)
        self.assertEqual(self.reactor.getDelayedCalls(), [])

    def test_a_report_that_fails_leaves_the_upload_in_force(self) -> None:
        self.relay.allow, self.relay.recorded = YES, RuntimeError("down")
        self.assertEqual(self.upload(identity(NEW)), {})
        self.assertEqual(self.master(), NEW)
        self.reactor.advance(1)
        self.assertEqual({body["outcome"] for body in self.relay.of("identity_outcome")}, {"replaced"})
        # The same body again, after a lost answer: no second question (D-36).
        self.assertEqual(self.upload(identity(NEW)), {})
        self.assertEqual(len(self.relay.of("replace_identity")), 1)

    def test_a_failed_upload_is_called_refused_only_with_the_old_key_still_stored(self) -> None:
        self.relay.allow = YES
        self.handler.upload_error = SynapseError(400, "Invalid signature")
        failed = self.upload(identity(NEW))
        self.assertEqual(failed.code, 400)
        self.assertEqual(self.master(), OLD)
        self.assertEqual([b["outcome"] for b in self.relay.of("identity_outcome")], ["refused"])

    def test_a_failed_upload_with_another_or_an_unreadable_state_is_reported_to_nobody(self) -> None:
        for name in ("stored before the error", "unreadable afterwards"):
            with self.subTest(name=name):
                self.setUp()
                self.relay.allow = YES
                self.handler.upload_error = RuntimeError("down")
                if name == "stored before the error":
                    self.handler.stores_before_error = True
                else:
                    self.handler.before_upload = self._break_store
                self.assertIsInstance(self.upload(identity(NEW)), RuntimeError)
                self.assertEqual(self.relay.of("identity_outcome"), [])
                # No report can follow, and the key is asked about no more.
                self.store.error = None
                self.handler.upload_error = None
                if self.master() == OLD:
                    self.assert_refused(self.upload(identity(NEW)))
                self.assertEqual(len(self.relay.of("replace_identity")), 1)

    async def _break_store(self) -> None:
        self.store.error = OSError()

    def test_the_second_of_two_uploads_at_once_sees_the_first(self) -> None:
        self.relay.allow = YES
        gate: defer.Deferred[None] = defer.Deferred()
        self.handler.before_upload = lambda: gate
        first, second = self.start(identity(NEW)), self.start(identity(NEW))
        self.assertEqual(len(self.relay.of("replace_identity")), 1)
        self.handler.before_upload = None
        gate.callback(None)
        self.reactor.advance(0)
        self.assertEqual((first.result, second.result), ({}, {}))
        self.assertEqual(len(self.handler.uploads), 1)
        self.assertEqual(len(self.relay.of("replace_identity")), 1)

    def test_people_do_not_wait_for_each_other_and_keep_their_own_refusals(self) -> None:
        self.store.put(BEN, identity(OLD))
        self.assert_refused(self.upload(identity(NEW)))
        self.relay.allow = YES
        self.assertEqual(self.upload(identity(NEW), BEN), {})
        self.assertEqual((self.master(), self.master(BEN)), (OLD, NEW))

    def test_too_many_refused_keys_of_one_person_are_refused_without_a_question(self) -> None:
        for number in range(CLOSED_MAX):
            self.assert_refused(self.upload(identity(other(chr(ord("C") + number)))))
        self.relay.allow = YES
        self.assert_refused(self.upload(identity(NEW)))
        self.assertEqual(len(self.relay.of("replace_identity")), CLOSED_MAX)
        self.store.put(BEN, identity(OLD))
        self.assertEqual(self.upload(identity(NEW), BEN), {})

    def test_failures_are_logged_without_identifiers(self) -> None:
        self.relay.allow = RuntimeError(f"{ANN} {NEW}")
        with self.assertLogs("dayflow_policy", "DEBUG") as logs:
            self.assert_refused(self.upload(identity(NEW)))
            self.store.error = RuntimeError(f"{ANN} {NEW}")
            self.assert_refused(self.upload(identity(other("Z"))))
        output = "\n".join(logs.output)
        self.assertIn("replace_identity", output)
        self.assertIn("RuntimeError", output)
        for private in (ANN, NEW, OLD):
            self.assertNotIn(private, output)


SETUP_KINDS = (
    "m.secret_storage.default_key",
    "m.secret_storage.key.abc",
    "m.cross_signing.master",
    "m.cross_signing.self_signing",
    "m.cross_signing.user_signing",
    "m.megolm_backup.v1",
)


class RecoverySetupTest(GuardTestCase):
    """What Synapse's own records say about an earlier recovery setup (D-46)."""

    def setUp(self) -> None:
        super().setUp()
        self.store.put(ANN, identity(OLD))
        self.relay.allow = YES

    def said(self, new: str = NEW) -> str:
        self.assertEqual(self.upload(identity(new)), {})
        [question] = [q for q in self.relay.of("replace_identity") if q["masterKey"] == new]
        return str(question["recoverySetup"])

    def test_never_only_for_a_person_without_any_such_row(self) -> None:
        self.records.store_data(BEN, "m.secret_storage.default_key")
        self.records.store_backup(BEN)
        for kind in ("m.push_rules", "m.direct", "m.secret_storage", "im.vector.setting", "m.cross"):
            self.records.store_data(ANN, kind)
        self.assertEqual(self.said(), "never")
        self.assertEqual(self.records.reads, 1)

    def test_every_kind_of_stored_secret_counts_also_emptied(self) -> None:
        for kind in SETUP_KINDS:
            for content in ('{"encrypted": {}}', "{}"):
                with self.subTest(kind=kind, content=content):
                    self.setUp()
                    self.records.store_data(ANN, kind, content)
                    self.assertEqual(self.said(), "exists")

    def test_a_key_backup_counts_also_marked_as_deleted(self) -> None:
        for deleted in (0, 1):
            with self.subTest(deleted=deleted):
                self.setUp()
                self.records.store_backup(ANN, deleted)
                self.assertEqual(self.said(), "exists")

    def test_what_cannot_be_read_is_unknown_and_never_taken_for_nothing(self) -> None:
        cases: dict[str, Callable[[], Any]] = {
            "database error": lambda: setattr(self.records, "instead", RuntimeError("down")),
            "cancelled": lambda: setattr(self.records, "instead", asyncio.CancelledError()),
            "twisted cancelled": lambda: setattr(self.records, "instead", defer.CancelledError()),
            "no table": lambda: self.records.db.execute("DROP TABLE e2e_room_keys_versions"),
            "no column": lambda: self.records.db.execute(
                "ALTER TABLE account_data RENAME COLUMN account_data_type TO kind"
            ),
            **{
                f"answer {odd!r}": lambda odd=odd: setattr(self.records, "instead", (odd,))
                for odd in (None, 0, 1, "never", [], [False])
            },
        }
        for name, damage in cases.items():
            with self.subTest(name=name):
                self.setUp()
                damage()
                self.assertEqual(self.said(), "unknown")

    def test_a_reading_that_takes_too_long_is_unknown_and_a_late_answer_changes_nothing(
        self,
    ) -> None:
        slow: defer.Deferred[Any] = defer.Deferred()
        self.records.instead = slow
        attempt = self.start(identity(NEW))
        self.reactor.advance(READ_SECONDS - 0.01)
        self.assertEqual(self.relay.questions, [])
        self.reactor.advance(0.01)
        self.assertLessEqual(READ_SECONDS, 2.0)
        self.assertEqual(attempt.result, {})
        [question] = self.relay.of("replace_identity")
        self.assertEqual(question["recoverySetup"], "unknown")
        slow.callback(False)  # too late: nobody waits for it
        self.reactor.advance(60)
        self.assertEqual(len(self.relay.of("replace_identity")), 1)

    def test_the_records_are_read_once_per_question_and_only_read(self) -> None:
        self.records.store_backup(ANN)
        del self.records.statements[:]
        self.assertEqual(self.said(), "exists")
        self.assertEqual(self.records.reads, 1)
        self.assertEqual(len(self.records.statements), 2)
        for statement in self.records.statements:
            self.assertTrue(statement.startswith("SELECT 1 FROM "), statement)
        # No question, no reading: the same keys again, and a first upload.
        self.assertEqual(self.upload(identity(NEW)), {})
        self.assertEqual(self.upload(identity(other("F")), BEN), {})
        self.assertEqual(self.records.reads, 1)

    def test_the_reading_is_under_the_lock_of_the_person(self) -> None:
        slow: defer.Deferred[Any] = defer.Deferred()
        self.records.instead = slow
        first, second = self.start(identity(NEW)), self.start(identity(other("G")))
        self.assertEqual(self.records.reads, 1)
        self.records.instead = None
        slow.callback(False)
        self.reactor.advance(0)
        self.assertEqual(first.result, {})
        self.assertEqual(second.result, {})
        self.assertEqual(self.records.reads, 2)
        self.assertEqual(
            [q["recoverySetup"] for q in self.relay.of("replace_identity")], ["never", "never"]
        )

    def test_a_failed_reading_is_logged_without_identifiers(self) -> None:
        self.records.instead = RuntimeError(f"{ANN} {NEW}")
        with self.assertLogs("dayflow_policy", "DEBUG") as logs:
            self.assertEqual(self.said(), "unknown")
        output = "\n".join(logs.output)
        self.assertIn("RuntimeError", output)
        for private in (ANN, NEW, OLD):
            self.assertNotIn(private, output)


class StartTest(GuardTestCase):
    """A Synapse that has changed must not start with half a guard."""

    def test_the_pinned_synapse_has_what_the_guard_needs(self) -> None:
        handler, store = object.__new__(E2eKeysHandler), object.__new__(DataStore)
        guard_identity(self.api_with(handler, store), self.relay.ask)
        self.assertEqual(
            set(vars(handler)), {"upload_signing_keys_for_user", "check_cross_signing_setup"}
        )

    def test_a_missing_or_changed_method_stops_the_start(self) -> None:
        async def changed(user_id: str, keys: Any, more: Any) -> None: ...

        def not_async(user_id: str, keys: Any) -> None: ...

        names = ("check_cross_signing_setup", "has_different_keys", "upload_signing_keys_for_user")
        for name in names:
            for broken in (None, changed, not_async):
                with self.subTest(name=name, broken=broken):
                    handler = Handler(self.store)
                    setattr(handler, name, broken)
                    with self.assertRaises(ConfigError):
                        guard_identity(self.api_with(handler, self.store), self.relay.ask)
                    self.assertNotIn("guarded", repr(vars(handler)))
        for store in (object(), SimpleNamespace(get_e2e_cross_signing_key=changed)):
            handler = Handler(self.store)
            with self.assertRaises(ConfigError):
                guard_identity(self.api_with(handler, store), self.relay.ask)
            self.assertEqual(set(vars(handler)) & set(names), set())

    def test_tables_without_the_columns_that_are_read_stop_the_start(self) -> None:
        broken = {
            "no account data": TABLES.replace("CREATE TABLE account_data", "CREATE TABLE other"),
            "no type": TABLES.replace("account_data_type", "kind"),
            "no backups": TABLES.replace("e2e_room_keys_versions", "e2e_versions"),
            "no person": TABLES.replace("user_id TEXT NOT NULL,\n    version", "owner TEXT,\n    version"),
        }
        for name, tables in broken.items():
            with self.subTest(name=name):
                records = Records(tables)
                self.addCleanup(records.close)
                handler = Handler(self.store)
                with self.assertRaises(ConfigError):
                    guard_identity(self.api_with(handler, self.store, records), self.relay.ask)
                self.assertEqual(vars(handler).keys() & {"upload_signing_keys_for_user"}, set())
        for pool in (None, object(), SimpleNamespace(engine=self.records.pool.engine)):
            with self.subTest(pool=pool):
                handler = Handler(self.store)
                api = self.api_with(handler, self.store)
                self.store.db_pool = pool  # type: ignore[attr-defined]
                with self.assertRaises(ConfigError):
                    guard_identity(api, self.relay.ask)
                self.assertEqual(vars(handler).keys() & {"upload_signing_keys_for_user"}, set())

    def test_if_only_one_of_the_two_can_be_replaced_neither_is(self) -> None:
        for fixed in ("check_cross_signing_setup", "upload_signing_keys_for_user"):
            with self.subTest(fixed=fixed):

                class Half(Handler):
                    def __setattr__(self, name: str, value: Any) -> None:
                        if name == fixed and "store" in vars(self) and self.locked:
                            raise AttributeError(name)
                        super().__setattr__(name, value)

                    locked = False

                handler = Half(self.store)
                Half.locked = True
                with self.assertRaises(ConfigError):
                    guard_identity(self.api_with(handler, self.store), self.relay.ask)
                for name in ("check_cross_signing_setup", "upload_signing_keys_for_user"):
                    self.assertEqual(getattr(handler, name).__func__, getattr(Handler, name))

    def test_a_setter_that_keeps_the_old_method_stops_the_start(self) -> None:
        class Deaf(Handler):
            def __setattr__(self, name: str, value: Any) -> None:
                if name != "upload_signing_keys_for_user":
                    super().__setattr__(name, value)

        handler = Deaf(self.store)
        with self.assertRaises(ConfigError):
            guard_identity(self.api_with(handler, self.store), self.relay.ask)
        self.assertEqual(
            handler.check_cross_signing_setup.__func__, Handler.check_cross_signing_setup
        )


class PublicKeyTest(unittest.TestCase):
    def test_only_one_key_in_the_form_that_clients_send(self) -> None:
        self.assertEqual(public_key(key(NEW)), NEW)
        two = {"keys": {f"ed25519:{NEW}": NEW, f"ed25519:{OLD}": OLD}}
        padded = {"keys": {f"ed25519:{NEW}=": f"{NEW}="}}
        for bad in (two, padded, {"keys": {f"ed25519:{OLD}": NEW}}, {"keys": {NEW: NEW}}):
            self.assertIsNone(public_key(bad))


if __name__ == "__main__":
    unittest.main()
