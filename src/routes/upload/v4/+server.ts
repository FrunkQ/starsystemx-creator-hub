import type { RequestHandler } from './$types';
import { redirect } from '@sveltejs/kit';

// ONE UPLOADER (D-114): SSE4 files go through the share page like everything else.
export const GET: RequestHandler = () => {
  throw redirect(308, '/upload');
};
