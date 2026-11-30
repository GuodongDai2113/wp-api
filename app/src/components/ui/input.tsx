import { forwardRef, type ComponentProps } from "react";
import { cn } from "../../lib/utils.js";

/** shadcn/ui 输入框组件的属性。 */
export interface InputProps extends ComponentProps<"input"> {
  /** 输入框外部追加的类名。 */
  className?: string;
}

/** 渲染官方 shadcn/ui 样式的输入框。 */
export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { className, type, ...props },
  ref
) {
  return (
    <input
      ref={ref}
      type={type}
      className={cn(
        "flex h-9 w-full min-w-0 rounded-md border border-input bg-transparent px-3 py-1 text-base shadow-xs outline-none transition-[color,box-shadow] selection:bg-primary selection:text-primary-foreground placeholder:text-muted-foreground disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 md:text-sm",
        "focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50",
        "aria-invalid:border-destructive aria-invalid:ring-destructive/20",
        className
      )}
      {...props}
    />
  );
});
