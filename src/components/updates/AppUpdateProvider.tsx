import { createContext, useContext, type PropsWithChildren } from 'react';
import { Modal } from 'react-native';

import { Box } from '@/components/ui/box';
import { Button, ButtonIcon, ButtonSpinner, ButtonText } from '@/components/ui/button';
import { DownloadIcon } from '@/components/ui/icon';
import { HStack } from '@/components/ui/hstack';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';
import { useAppUpdates } from '@/hooks/useAppUpdates';

const UpdateContext = createContext<ReturnType<typeof useAppUpdates> | null>(null);

export function AppUpdateProvider({ children }: PropsWithChildren) {
  const updater = useAppUpdates();
  return (
    <UpdateContext.Provider value={updater}>
      {children}
      <AppUpdateDialog />
    </UpdateContext.Provider>
  );
}

export function UpdateHeaderButton() {
  const updater = useContext(UpdateContext);
  if (!updater?.release) return null;
  return (
    <Button size="sm" variant="default" onPress={updater.show} accessibilityLabel="Güncellemeyi aç">
      <ButtonIcon as={DownloadIcon} />
      <ButtonText>Güncelle</ButtonText>
    </Button>
  );
}

function AppUpdateDialog() {
  const updater = useContext(UpdateContext);
  if (!updater?.release) return null;
  const downloading = updater.phase === 'downloading';
  const downloaded = ['ready', 'permission-required', 'installer-opened'].includes(updater.phase);
  return (
    <Modal transparent visible={updater.visible} animationType="fade" onRequestClose={updater.dismiss}>
      <Box style={{ flex: 1 }} className="items-center justify-center bg-foreground/50 p-6">
        <Box style={{ width: '100%', maxWidth: 440 }} className="rounded-2xl border border-border bg-card p-6">
          <VStack space="md">
            <Text size="lg" bold className="text-foreground">Yeni sürüm mevcut</Text>
            <Text size="sm" className="text-muted-foreground">
              {`Tarihi İznik Fırını ${updater.release.version} hazır. Güncellemeyi indirip yüklemek ister misiniz?`}
            </Text>
            {downloading ? <Text accessibilityLiveRegion="polite" size="sm">{`İndiriliyor… %${updater.progress}`}</Text> : null}
            {updater.phase === 'permission-required' ? (
              <Text size="sm">Android ayarlarında bu uygulamadan yüklemeye izin verin. Geri döndüğünüzde kurulum açılacak.</Text>
            ) : null}
            {updater.phase === 'installer-opened' ? (
              <Text size="sm">Kurulum ekranında Yükle’ye dokunun. Kurulumu kapattıysanız yeniden açabilirsiniz.</Text>
            ) : null}
            {updater.error ? <Text size="sm" className="text-destructive" accessibilityRole="alert">{updater.error}</Text> : null}
            <HStack space="sm" className="justify-end">
              <Button variant="outline" onPress={updater.dismiss} disabled={downloading}><ButtonText>Sonra</ButtonText></Button>
              <Button onPress={() => { void updater.update(); }} disabled={downloading}>
                {downloading ? <ButtonSpinner /> : <ButtonIcon as={DownloadIcon} />}
                <ButtonText>{downloading ? 'İndiriliyor…' : downloaded ? 'Yükle' : updater.error ? 'Tekrar dene' : 'Evet'}</ButtonText>
              </Button>
            </HStack>
          </VStack>
        </Box>
      </Box>
    </Modal>
  );
}
