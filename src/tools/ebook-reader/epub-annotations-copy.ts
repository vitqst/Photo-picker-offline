export const epubAnnotationColors = {
  yellow: "#ffd633",
  green: "#44c86a",
  blue: "#4a9bff",
  pink: "#f276b7",
} as const;

export type EpubAnnotationColor = keyof typeof epubAnnotationColors;

export const epubAnnotationCopy = {
  en: {
    label: "Annotations", bookmark: "Bookmark position", bookmarkItem: "Bookmark",
    highlightItem: "Highlight", jump: "Go to location", remove: "Delete annotation",
    note: "Note", save: "Save note", export: "Export Markdown", location: "Location",
    empty: "No annotations yet.", loading: "Loading annotations…",
    error: "Could not load or save annotations.", retry: "Retry",
    names: { yellow: "Yellow", green: "Green", blue: "Blue", pink: "Pink" },
    actions: { yellow: "Highlight in yellow", green: "Highlight in green", blue: "Highlight in blue", pink: "Highlight in pink" },
  },
  vi: {
    label: "Chú thích", bookmark: "Đánh dấu vị trí", bookmarkItem: "Dấu trang",
    highlightItem: "Đoạn tô sáng", jump: "Đi đến vị trí", remove: "Xóa chú thích",
    note: "Ghi chú", save: "Lưu ghi chú", export: "Xuất Markdown", location: "Vị trí",
    empty: "Chưa có chú thích.", loading: "Đang tải chú thích…",
    error: "Không thể tải hoặc lưu chú thích.", retry: "Thử lại",
    names: { yellow: "Vàng", green: "Xanh lá", blue: "Xanh dương", pink: "Hồng" },
    actions: { yellow: "Tô sáng màu vàng", green: "Tô sáng màu xanh lá", blue: "Tô sáng màu xanh dương", pink: "Tô sáng màu hồng" },
  },
};

export type EpubAnnotationsLocale = keyof typeof epubAnnotationCopy;
