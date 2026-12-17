package reflowagent;

import java.lang.instrument.ClassFileTransformer;
import java.lang.instrument.Instrumentation;
import java.security.ProtectionDomain;
import org.objectweb.asm.ClassReader;
import org.objectweb.asm.ClassVisitor;
import org.objectweb.asm.ClassWriter;
import org.objectweb.asm.MethodVisitor;
import org.objectweb.asm.Opcodes;

/**
 * Counts DynamicLayout.reflow, the characters it lays out and DynamicLayout$ChangeWatcher callbacks by injecting static
 * calls into reflowagent.Counters.
 */
public final class Agent {
    private static final String COUNTERS = "reflowagent/Counters";
    private static final String BUILDER = "android/text/StaticLayout$Builder";

    public static void premain(String args, Instrumentation inst) {
        inst.addTransformer(new ClassFileTransformer() {
            @Override
            public byte[] transform(ClassLoader loader, String name, Class<?> redefined, ProtectionDomain domain, byte[] bytes) {
                if (!"android/text/DynamicLayout".equals(name) && !"android/text/DynamicLayout$ChangeWatcher".equals(name) && !BUILDER.equals(name)) return null;
                try {
                    ClassReader reader = new ClassReader(bytes);
                    ClassWriter writer = new ClassWriter(reader, ClassWriter.COMPUTE_MAXS);
                    reader.accept(new Instrument(writer, name), 0);
                    System.err.println("reflow agent: instrumented " + name);
                    return writer.toByteArray();
                } catch (Throwable error) {
                    error.printStackTrace();
                    return null;
                }
            }
        });
    }

    private static final class Instrument extends ClassVisitor {
        private final String owner;

        Instrument(ClassVisitor next, String owner) {
            super(Opcodes.ASM9, next);
            this.owner = owner;
        }

        @Override
        public MethodVisitor visitMethod(int access, String name, String descriptor, String signature, String[] exceptions) {
            MethodVisitor mv = super.visitMethod(access, name, descriptor, signature, exceptions);
            if (owner.equals("android/text/DynamicLayout") && name.equals("reflow") && descriptor.equals("(Ljava/lang/CharSequence;III)V")) {
                return new MethodVisitor(Opcodes.ASM9, mv) {
                    @Override
                    public void visitCode() {
                        super.visitCode();
                        super.visitVarInsn(Opcodes.ILOAD, 2);
                        super.visitVarInsn(Opcodes.ILOAD, 3);
                        super.visitVarInsn(Opcodes.ILOAD, 4);
                        super.visitMethodInsn(Opcodes.INVOKESTATIC, COUNTERS, "reflowEnter", "(III)V", false);
                    }

                    @Override
                    public void visitInsn(int opcode) {
                        if (opcode == Opcodes.RETURN) super.visitMethodInsn(Opcodes.INVOKESTATIC, COUNTERS, "reflowExit", "()V", false);
                        super.visitInsn(opcode);
                    }
                };
            }
            // DynamicLayout.reflow lays out the region it widened to paragraphs and WrapTogetherSpans through a builder:
            // obtain(text, start, end, paint, width) the first time, setText(text, start, end) on its cached one after.
            if (owner.equals(BUILDER)) {
                final int startSlot;
                if (name.equals("obtain") && descriptor.equals("(Ljava/lang/CharSequence;IILandroid/text/TextPaint;I)Landroid/text/StaticLayout$Builder;")) startSlot = 1;
                else if (name.equals("setText") && descriptor.equals("(Ljava/lang/CharSequence;II)Landroid/text/StaticLayout$Builder;")) startSlot = 2;
                else return mv;
                return new MethodVisitor(Opcodes.ASM9, mv) {
                    @Override
                    public void visitCode() {
                        super.visitCode();
                        super.visitVarInsn(Opcodes.ILOAD, startSlot);
                        super.visitVarInsn(Opcodes.ILOAD, startSlot + 1);
                        super.visitMethodInsn(Opcodes.INVOKESTATIC, COUNTERS, "laidOut", "(II)V", false);
                    }
                };
            }
            if (owner.equals("android/text/DynamicLayout$ChangeWatcher")) {
                final String hook;
                final boolean passWhat;
                switch (name) {
                    case "onTextChanged": hook = "textChanged"; passWhat = false; break;
                    case "onSpanChanged": hook = "spanChanged"; passWhat = true; break;
                    case "onSpanAdded": hook = "spanAdded"; passWhat = true; break;
                    case "onSpanRemoved": hook = "spanRemoved"; passWhat = true; break;
                    default: return mv;
                }
                return new MethodVisitor(Opcodes.ASM9, mv) {
                    @Override
                    public void visitCode() {
                        super.visitCode();
                        if (passWhat) {
                            super.visitVarInsn(Opcodes.ALOAD, 2);
                            super.visitMethodInsn(Opcodes.INVOKESTATIC, COUNTERS, hook, "(Ljava/lang/Object;)V", false);
                        } else {
                            super.visitMethodInsn(Opcodes.INVOKESTATIC, COUNTERS, hook, "()V", false);
                        }
                    }
                };
            }
            return mv;
        }
    }
}
