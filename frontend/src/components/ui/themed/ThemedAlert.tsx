import { forwardRef, type HTMLAttributes, type ReactNode } from 'react'
import { cn } from '../../../lib/utils'
import { AlertCircle } from 'lucide-react'

export interface ThemedAlertProps extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode;
  variant?: 'default' | 'destructive';
}

type ThemedAlertDescriptionProps = HTMLAttributes<HTMLParagraphElement>

const baseStyles = 'relative w-full rounded-md border p-3 text-sm'

const variantStyles: Record<NonNullable<ThemedAlertProps['variant']>, string> = {
  default: 'border-studio-accent/40 bg-studio-accent/10 text-studio-text',
  destructive: 'border-studio-error/40 bg-studio-error/10 text-studio-text',
}

export const ThemedAlert = forwardRef<HTMLDivElement, ThemedAlertProps>(
  ({ children, variant = 'default', className, role, ...props }, ref) => {
    return (
      <div
        ref={ref}
        className={cn(
          baseStyles,
          variantStyles[variant],
          className
        )}
        role={role ?? (variant === 'destructive' ? 'alert' : 'status')}
        {...props}
      >
        {variant === 'destructive' && <AlertCircle className="absolute left-2 top-2 h-4 w-4 text-studio-error" aria-hidden="true" />}
        <div className={variant === 'destructive' ? 'min-w-0 pl-6' : 'min-w-0'}>
          {children}
        </div>
      </div>
    )
  }
);

export const ThemedAlertDescription = forwardRef<HTMLParagraphElement, ThemedAlertDescriptionProps>(
  ({ className, ...props }, ref) => (
    <p
      ref={ref}
      className={cn('min-w-0 text-sm', className)}
      {...props}
    />
  )
);