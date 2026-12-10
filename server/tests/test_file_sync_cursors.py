from server.file_sync import _follow_cursors, _map_position


def test_position_before_an_edit_stays_put():
    # "hello world" -> "hello there world"
    assert _map_position([6, [0, "there "], 5], 3) == 3


def test_position_after_an_insert_moves_by_its_length():
    assert _map_position([6, [0, "there "], 5], 8) == 14


def test_insert_exactly_at_a_position_goes_after_it():
    assert _map_position([6, [0, "there "], 5], 6) == 6


def test_position_inside_replaced_text_moves_to_its_start():
    # "hello world" -> "hello you"
    assert _map_position([6, [5, "you"]], 8) == 6


def test_multi_line_inserts_and_surrogate_pairs_count_in_utf16_units():
    assert _map_position([0, [0, "a", "😀"], 4], 2) == 6


def test_cursors_follow_an_edit_made_above_them():
    # Jun's cursor is on line 3; Ana inserts a line at the top of the same file.
    presence = {
        "jun": {"cursor": {"from": 20, "to": 20, "fileId": 7}},
        "sam": {"cursor": {"from": 20, "to": 20, "fileId": 8}},
        "ana": {"cursor": {"from": 0, "to": 0, "fileId": 7}},
    }

    _follow_cursors(presence, 7, [[0, "import random", ""], 30], "ana", {"from": 14, "to": 14, "fileId": 7})

    assert presence["jun"]["cursor"] == {"from": 34, "to": 34, "fileId": 7}
    assert presence["sam"]["cursor"] == {"from": 20, "to": 20, "fileId": 8}
    assert presence["ana"]["cursor"] == {"from": 14, "to": 14, "fileId": 7}


def test_sender_without_a_cursor_keeps_their_last_one():
    presence = {"ana": {"cursor": {"from": 3, "to": 3, "fileId": 7}}}

    _follow_cursors(presence, 7, [3, [0, "x"]], "ana", None)

    assert presence["ana"]["cursor"] == {"from": 3, "to": 3, "fileId": 7}
