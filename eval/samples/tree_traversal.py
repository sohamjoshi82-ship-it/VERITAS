"""Synthetic example: binary search tree insertion and iterative traversal."""

class TreeNode:
    def __init__(self, value: int):
        self.value = value
        self.left = None
        self.right = None


def insert(root: TreeNode | None, value: int) -> TreeNode:
    if root is None:
        return TreeNode(value)
    if value < root.value:
        root.left = insert(root.left, value)
    elif value > root.value:
        root.right = insert(root.right, value)
    return root


def inorder(root: TreeNode | None) -> list[int]:
    values = []
    stack = []
    current = root
    while current is not None or stack:
        while current is not None:
            stack.append(current)
            current = current.left
        current = stack.pop()
        values.append(current.value)
        current = current.right
    return values
