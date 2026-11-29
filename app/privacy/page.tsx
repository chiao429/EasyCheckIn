import Link from 'next/link';
import { SiteFooter } from '@/components/SiteFooter';

export const metadata = {
  title: '隱私權保護暨服務及聲明條款 - EasyCheck',
};

export default function PrivacyPage() {
  return (
    <div className="min-h-screen craft-field flex flex-col">
      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-10 md:py-16">
        <p className="mb-3 text-sm text-slate-500">EasyCheckIn · 最後更新：2026 年 11 月 16 日</p>
        <h1 className="mb-8 text-3xl font-semibold leading-tight text-slate-900 md:text-4xl">
          隱私權保護暨服務及聲明條款
        </h1>

        <div className="space-y-8 rounded-2xl border border-[#f0e9e1] bg-white p-6 text-sm leading-7 text-slate-700 shadow-sm md:p-9">
          <section>
            <h2 className="mb-2 text-lg font-semibold text-slate-900">一、適用範圍與服務角色</h2>
            <p>
              EasyCheckIn（以下稱「本服務」）提供活動名單管理、報到、簽到狀況查詢及相關行政功能。活動主辦單位負責決定蒐集哪些資料、蒐集目的及保存期間；本服務依主辦單位設定協助處理活動資料。實際資料欄位會依活動及所用名單格式不同而異。
            </p>
          </section>

          <section>
            <h2 className="mb-2 text-lg font-semibold text-slate-900">二、蒐集與使用的資料</h2>
            <p>
              活動名單可能包含姓名、報名序號、性別、所屬小組、聯絡方式、備註及其他由主辦單位設定的欄位；系統亦會處理報到狀態、到達時間及必要的操作紀錄。資料用於核對報名、現場報到、活動人數統計、行政管理及排除系統問題，不作與活動無關的行銷用途。
            </p>
            <p className="mt-2">
              使用者可能透過報到頁提供姓名或報名序號以查找名單。兒童活動資料應由家長／監護人或主辦單位依其適用規範提供及管理。
            </p>
          </section>

          <section>
            <h2 className="mb-2 text-lg font-semibold text-slate-900">三、資料儲存、分享與保護</h2>
            <p>
              活動資料主要存放於主辦單位管理或授權的 Google 試算表及 Google 雲端硬碟；本服務也會在提供網頁功能所需的代管環境處理請求。資料可能依相關服務供應商的基礎設施於不同地區處理。資料僅供獲授權的主辦單位管理員及工作人員，依職務需要存取；除提供服務、依法令要求或保護使用者及服務所必要外，不會任意提供給無關第三人。
            </p>
            <p className="mt-2">
              本服務採取帳號權限及系統存取控制等措施降低未授權存取風險。網路傳輸或第三方服務仍可能發生中斷、錯誤或安全事件；主辦單位應妥善管理名單分享權限、管理密碼及 QR Code 連結。
            </p>
          </section>

          <section>
            <h2 className="mb-2 text-lg font-semibold text-slate-900">四、保存期間與個人資料權利</h2>
            <p>
              資料保存期間由活動主辦單位依活動目的、行政需要及適用法令管理，目的消失或保存期限屆滿後，主辦單位應依適用規範刪除或停止使用資料。您可依法向個別活動的資料管理者請求查詢、閱覽、複製、更正、停止蒐集／處理／利用或刪除；請聯絡該活動主辦單位。名單由主辦單位管理，向本服務提出請求時，我們會協助轉達或依其授權處理。
            </p>
          </section>

          <section>
            <h2 className="mb-2 text-lg font-semibold text-slate-900">五、使用者與主辦單位責任</h2>
            <ul className="list-disc space-y-1 pl-6">
              <li>使用者應提供正確且必要的報到資訊，並避免冒用他人資料或未經授權分享管理連結。</li>
              <li>主辦單位應確認其有適當依據蒐集及使用名單資料，向參與者提供必要告知，並限制名單與後台權限。</li>
              <li>使用本服務時不得干擾系統運作、嘗試未授權存取，或將服務用於違法或侵害他人權益的用途。</li>
            </ul>
          </section>

          <section>
            <h2 className="mb-2 text-lg font-semibold text-slate-900">六、服務調整與可用性</h2>
            <p>
              本服務會因維護、更新、網路狀況或第三方服務異常而暫停或調整功能。我們會盡力維持服務運作，但不保證服務不間斷或完全沒有錯誤。若資料有誤或無法報到，請向現場工作人員或活動主辦單位確認；重要活動紀錄應由主辦單位自行核對與備份。
            </p>
          </section>

          <section>
            <h2 className="mb-2 text-lg font-semibold text-slate-900">七、條款更新與聯絡方式</h2>
            <p>
              若您不提供報到所需資料，主辦單位可能無法在本服務中核對您的報名或完成簽到。本條款可能因服務功能或適用規範調整而更新，更新版本會公布於本頁。對活動個人資料的問題，請聯絡該活動主辦單位；對本服務運作的問題，請透過服務提供者 JO-YANG 或活動主辦單位轉達。
            </p>
          </section>

          <p className="border-t border-[#f0e9e1] pt-5 text-xs text-slate-500">
            本頁為 EasyCheckIn 的服務與隱私說明；各活動的實際資料管理方式及告知內容，仍以活動主辦單位提供的資訊為準。
          </p>
        </div>

        <div className="mt-8">
          <Link href="/activities" className="inline-flex items-center rounded-full border border-[#f0e9e1] bg-white px-4 py-2 text-sm text-slate-700 transition-colors hover:bg-[#f9f8f6]">
            返回活動列表
          </Link>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
