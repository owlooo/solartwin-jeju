import React, { useEffect } from 'react';
import { motion, useSpring, useTransform, type Transition } from 'motion/react';

export const SPRING_SNAPPY: Transition = {
  type: 'spring',
  stiffness: 420,
  damping: 32,
  mass: 0.8,
};

export const SPRING_SMOOTH: Transition = {
  type: 'spring',
  stiffness: 260,
  damping: 28,
  mass: 0.9,
};

export const EASE_FLUID = [0.22, 1, 0.36, 1] as const;

interface AnimatedNumberProps {
  value: number;
  format?: (latest: number) => string;
  className?: string;
}

export const AnimatedNumber: React.FC<AnimatedNumberProps> = ({
  value,
  format,
  className = '',
}) => {
  const spring = useSpring(value, {
    stiffness: 210,
    damping: 28,
    mass: 0.8,
  });

  useEffect(() => {
    spring.set(value);
  }, [spring, value]);

  const display = useTransform(spring, (latest) =>
    format ? format(latest) : Math.round(latest).toLocaleString()
  );

  return React.createElement(motion.span as React.ComponentType<any>, {
    className: `tabular-nums ${className}`.trim(),
    children: display,
  });
};
