import { defineConfig } from 'vite';

// 저장소의 docs/commander 로 빌드한다. GitHub Pages 에서 …/commander/ 로 열린다.
export default defineConfig({
  base: './',
  build: {
    outDir: '../docs/commander',
    emptyOutDir: true,
    chunkSizeWarningLimit: 2000,
  },
});
