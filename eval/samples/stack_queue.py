"""Synthetic example: stack and circular queue with explicit boundaries."""

class Stack:
    def __init__(self):
        self.items = []

    def push(self, value):
        self.items.append(value)

    def pop(self):
        if not self.items:
            raise IndexError("pop from empty stack")
        return self.items.pop()


class CircularQueue:
    def __init__(self, capacity: int):
        if capacity < 1:
            raise ValueError("capacity must be positive")
        self.data = [None] * capacity
        self.head = 0
        self.size = 0

    def enqueue(self, value):
        if self.size == len(self.data):
            return False
        tail = (self.head + self.size) % len(self.data)
        self.data[tail] = value
        self.size += 1
        return True

    def dequeue(self):
        if self.size == 0:
            raise IndexError("dequeue from empty queue")
        value = self.data[self.head]
        self.data[self.head] = None
        self.head = (self.head + 1) % len(self.data)
        self.size -= 1
        return value
