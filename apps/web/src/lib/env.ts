import { z } from 'zod';

const HttpUrlSchema = z
  .string()
  .url()
  .refine(
    (value) => value.startsWith('http://') || value.startsWith('https://'),
    'must use http:// or https:// protocol',
  );

const PublicEnvSchema = z.object({
  NEXT_PUBLIC_API_URL: HttpUrlSchema.default('http://localhost:4000/api/v1'),
});

export type PublicEnv = z.infer<typeof PublicEnvSchema>;

export function getPublicEnv(input: Record<string, string | undefined> = process.env): PublicEnv {
  const parsed = PublicEnvSchema.safeParse({
    NEXT_PUBLIC_API_URL: input['NEXT_PUBLIC_API_URL'],
  });

  if (!parsed.success) {
    throw new Error('Invalid public environment configuration for web app.');
  }

  return parsed.data;
}
