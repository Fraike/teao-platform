import { Alert, Button, Image, Progress } from 'antd';
import type { ReactNode } from 'react';
import type { useSampleImage } from './useSampleImage';
import styles from './Samples.module.css';

export function SampleImagePreview({ image, remove, children }: {
  image: ReturnType<typeof useSampleImage>['image']; remove: () => void; children?: ReactNode;
}) {
  if (!image) return null;
  return <div className={styles.imagePreview}>
    {image.url && <div className={styles.picture}>
      <Image src={image.url} width={88} height={82} alt="本次粘贴或上传的图片" />
      <Button size="small" type="text" onClick={remove}>移除图片</Button>
    </div>}
    <div>
      {image.progress !== undefined && <div role="status">正在识别图片
        <Progress size="small" percent={Math.round(image.progress * 100)} /></div>}
      {image.error && <Alert type="warning" showIcon title={image.error} />}
      {children}
    </div>
  </div>;
}
