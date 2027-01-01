"""Synthetic example: singly linked list append and reversal."""

class Node:
    def __init__(self, value: int):
        self.value = value
        self.next = None


def append(head: Node | None, value: int) -> Node:
    node = Node(value)
    if head is None:
        return node
    current = head
    while current.next is not None:
        current = current.next
    current.next = node
    return head


def reverse(head: Node | None) -> Node | None:
    previous = None
    current = head
    while current is not None:
        following = current.next
        current.next = previous
        previous, current = current, following
    return previous
