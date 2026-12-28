ASSERT(__flash_binary_end <= 0x101fe000, "firmware overlaps commissioning journal")
ASSERT(__StackTop == 0x20040000 && __StackBottom == 0x20038000, "require 32 KiB verifier/application stack")
ASSERT(__StackLimit <= __StackBottom, "stack overlaps main RAM")
ASSERT(SIZEOF(.scratch_y) == 0, "SCRATCH_Y reserved for stack")
